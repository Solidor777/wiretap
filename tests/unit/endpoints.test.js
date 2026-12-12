// @vitest-environment node
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import {
   BridgeError,
   EndpointGoneError,
   ENDPOINTS_WARN,
   EndpointTimeoutError,
   ROUTE_ORDER,
   createEndpointRegistry,
   createRouter,
   formatBridgeError,
   normalizeAckError,
   validateIdentify,
} from '../../server/endpoints.ts';
import { sanitizeRegistry } from '../../server/toolRegistry.ts';
import { registryPayload, script } from './scriptFixtures.js';
import { truncateUtf8 } from '../../server/utf8.ts';
import { closedGateState } from '../../shared/gates.js';
import { defaultBridgeSettings } from '../../shared/bridgeSettings.js';
import { BACKUP_SIDECAR_CODES, TRASH_FAILED } from '../../shared/backup.js';
import {
   BRIDGE_APPROVAL_ASK,
   ENDPOINT_GONE,
   GATE_DENIED,
   ENDPOINT_TIMEOUT,
   ENDPOINT_UNAVAILABLE,
   NOT_GM,
   NO_ENDPOINT,
   OP_CALL_TOOL,
   OP_FAILED,
   PROTOCOL_MISMATCH,
   PROTOCOL_VERSION,
   TOOL_GONE,
   WRITE_LOG_UUIDS_MAX,
   WRITTEN_UUIDS_KEY,
} from '$shared/protocol.js';

/**
 * Build a valid identify payload.
 * @param {object} [overrides] - Fields replacing the defaults.
 * @returns {object} The payload.
 */
function identify(overrides = {}) {
   return {
      protocolVersion: PROTOCOL_VERSION,
      userId: 'u1',
      userName: 'GM',
      isGM: true,
      kind: 'human',
      dom: true,
      ...overrides,
   };
}

/** @type {string} The refusal of a dom call when no endpoint of either kind can run DOM scripts. */
const NO_DOM_ENDPOINT =
   'No DOM-capable GM endpoint is connected: enable an agent, or open a GM tab in Foundry with Wiretap enabled.';

/**
 * Register an endpoint of a kind in a registry.
 * @param {ReturnType<typeof createEndpointRegistry>} registry - The registry that receives the endpoint.
 * @param {string} socketId - The id of the fake socket the endpoint belongs to.
 * @param {string} kind - Either 'human' or 'agent'.
 * @param {boolean} [dom] - Whether the endpoint can run DOM scripts (default true).
 * @returns {void}
 */
function add(registry, socketId, kind, dom = true) {
   registry.register(socketId, validateIdentify(identify({ userId: socketId, kind, dom })).identity);
}

describe('createEndpointRegistry', () => {
   it('adds an endpoint with its identity and a registration time', () => {
      const registry = createEndpointRegistry(() => 1234);
      add(registry, 's1', 'agent');
      expect(registry.list()).toEqual([
         {
            socketId: 's1',
            userId: 's1',
            userName: 'GM',
            kind: 'agent',
            dom: true,
            gateState: closedGateState(),
            settings: defaultBridgeSettings(),
            tools: [],
            skills: [],
            skillsPushed: false,
            health: 'healthy',
            registeredAt: 1234,
         },
      ]);
   });

   it('updates the entry of a repeated identify on the same socket and keeps its position', () => {
      const registry = createEndpointRegistry();
      add(registry, 's1', 'human');
      add(registry, 's2', 'human');
      add(registry, 's1', 'agent');
      expect(registry.list().map((e) => [e.socketId, e.kind])).toEqual([['s1', 'agent'], ['s2', 'human']]);
   });

   it('removes an endpoint', () => {
      const registry = createEndpointRegistry();
      add(registry, 's1', 'human');
      registry.remove('s1');
      expect(registry.list()).toEqual([]);
      expect(() => registry.remove('s1')).not.toThrow();
   });

   it('returns the first registered endpoint of a kind (insertion order tiebreak)', () => {
      const registry = createEndpointRegistry();
      add(registry, 'a', 'human');
      add(registry, 'b', 'agent');
      add(registry, 'c', 'agent');
      expect(registry.firstOfKind('agent')?.socketId).toBe('b');
      expect(registry.firstOfKind('human')?.socketId).toBe('a');
   });
});

describe('createEndpointRegistry gate state', () => {
   it('stores the gate state of the identity', () => {
      const registry = createEndpointRegistry();
      registry.register('s1', validateIdentify(identify({ gateState: { allowFileUpload: true } })).identity);
      expect(registry.get('s1').gateState).toEqual({ ...closedGateState(), allowFileUpload: true });
   });

   it('replaces the gate state with setGateState', () => {
      const registry = createEndpointRegistry();
      add(registry, 's1', 'human');
      registry.setGateState('s1', { ...closedGateState(), allowMacroExecution: true });
      expect(registry.get('s1').gateState.allowMacroExecution).toBe(true);
   });

   it('ignores setGateState for an unregistered socket', () => {
      const registry = createEndpointRegistry();
      registry.setGateState('ghost', { ...closedGateState(), allowMacroExecution: true });
      expect(registry.get('ghost')).toBeUndefined();
      expect(registry.list()).toEqual([]);
   });

   it('replaces the gate state when the same socket identifies again', () => {
      const registry = createEndpointRegistry();
      registry.register('s1', validateIdentify(identify({ gateState: { allowFileUpload: true } })).identity);
      add(registry, 's1', 'human');
      expect(registry.get('s1').gateState).toEqual(closedGateState());
   });
});

describe('createEndpointRegistry health', () => {
   it('registers a new endpoint as healthy', () => {
      const registry = createEndpointRegistry();
      add(registry, 's1', 'agent');
      expect(registry.get('s1').health).toBe('healthy');
   });

   it('restricts firstOfKind to DOM-capable endpoints when asked', () => {
      const registry = createEndpointRegistry();
      add(registry, 'a1', 'agent', false);
      add(registry, 'a2', 'agent', true);
      add(registry, 'h1', 'human', false);
      expect(registry.firstOfKind('agent')?.socketId).toBe('a1');
      expect(registry.firstOfKind('agent', { dom: true })?.socketId).toBe('a2');
      expect(registry.firstOfKind('human', { dom: true })).toBeUndefined();
      registry.setHealth('a2', 'unresponsive');
      expect(registry.firstOfKind('agent', { dom: true })).toBeUndefined();
   });

   it('skips an unresponsive endpoint in firstOfKind and keeps registration order among the rest', () => {
      const registry = createEndpointRegistry();
      add(registry, 'a1', 'agent');
      add(registry, 'a2', 'agent');
      add(registry, 'a3', 'agent');
      registry.setHealth('a1', 'unresponsive');
      expect(registry.firstOfKind('agent')?.socketId).toBe('a2');
      registry.setHealth('a2', 'unresponsive');
      expect(registry.firstOfKind('agent')?.socketId).toBe('a3');
      registry.setHealth('a3', 'unresponsive');
      expect(registry.firstOfKind('agent')).toBeUndefined();
      expect(registry.list()).toHaveLength(3);
   });

   it('keeps the current health and position on a repeated identify of the same socket', () => {
      const registry = createEndpointRegistry();
      add(registry, 'a1', 'agent');
      add(registry, 'a2', 'agent');
      registry.setHealth('a1', 'unresponsive');
      add(registry, 'a1', 'agent');
      expect(registry.get('a1').health).toBe('unresponsive');
      expect(registry.firstOfKind('agent')?.socketId).toBe('a2');
      registry.setHealth('a1', 'healthy');
      add(registry, 'a1', 'agent');
      expect(registry.get('a1').health).toBe('healthy');
      expect(registry.firstOfKind('agent')?.socketId).toBe('a1');
   });

   it('ignores setHealth and get for a socket that is not registered', () => {
      const registry = createEndpointRegistry();
      expect(() => registry.setHealth('ghost', 'unresponsive')).not.toThrow();
      expect(registry.get('ghost')).toBeUndefined();
      expect(registry.list()).toEqual([]);
   });
});

describe('createEndpointRegistry tools', () => {
   /**
    * Build a registry tool.
    * @param {string} name - The name to give the tool.
    * @returns {object} A tool in the shape the registry stores.
    */
   function tool(name) {
      return {
         name,
         description: 'A synthetic tool.',
         shape: {},
         signature: name,
      };
   }

   it('registers an endpoint with no tools', () => {
      const registry = createEndpointRegistry();
      add(registry, 's1', 'human');
      expect(registry.get('s1').tools).toEqual([]);
   });

   it('replaces the tools of a registered socket and ignores an unregistered one', () => {
      const registry = createEndpointRegistry();
      add(registry, 's1', 'human');
      registry.setTools('s1', [
         tool('a'),
         tool('b'),
      ]);
      expect(registry.get('s1').tools.map((entry) => entry.name)).toEqual([
         'a',
         'b',
      ]);
      registry.setTools('s1', [tool('c')]);
      expect(registry.get('s1').tools.map((entry) => entry.name)).toEqual(['c']);
      registry.setTools('ghost', [tool('x')]);
      expect(registry.get('ghost')).toBeUndefined();
   });

   it('keeps the tools when the same socket identifies again', () => {
      const registry = createEndpointRegistry();
      add(registry, 's1', 'human');
      registry.setTools('s1', [tool('a')]);
      add(registry, 's1', 'human');
      expect(registry.get('s1').tools.map((entry) => entry.name)).toEqual(['a']);
   });
});

describe('createEndpointRegistry change notifications', () => {
   /**
    * Build a registry with a counting listener.
    * @returns {{ registry: ReturnType<typeof createEndpointRegistry>, listener: import('vitest').Mock }} The pieces.
    */
   function setup() {
      const registry = createEndpointRegistry();
      const listener = vi.fn();
      registry.subscribe(listener);
      return { registry, listener };
   }

   it('notifies on register, a repeated identify, tools, health and removal', () => {
      const { registry, listener } = setup();
      add(registry, 's1', 'human');
      expect(listener).toHaveBeenCalledTimes(1);
      add(registry, 's1', 'human');
      expect(listener).toHaveBeenCalledTimes(2);
      registry.setTools('s1', []);
      expect(listener).toHaveBeenCalledTimes(3);
      registry.setHealth('s1', 'unresponsive');
      expect(listener).toHaveBeenCalledTimes(4);
      registry.remove('s1');
      expect(listener).toHaveBeenCalledTimes(5);
   });

   it('does not notify for a gate state, an unchanged health, or an unregistered socket', () => {
      const { registry, listener } = setup();
      add(registry, 's1', 'human');
      listener.mockClear();
      registry.setGateState('s1', {
         ...closedGateState(),
         allowFileUpload: true,
      });
      registry.setHealth('s1', 'healthy');
      registry.setHealth('ghost', 'unresponsive');
      registry.setTools('ghost', []);
      registry.remove('ghost');
      expect(listener).not.toHaveBeenCalled();
   });

   it('notifies subscribers when allowedPluginModules changes and not for another gate', () => {
      const { registry, listener } = setup();
      add(registry, 'a', 'agent');
      listener.mockClear();
      registry.setGateState('a', {
         ...closedGateState(),
         allowUserWrites: true,
      });
      expect(listener).toHaveBeenCalledTimes(0);
      registry.setGateState('a', {
         ...closedGateState(),
         allowedPluginModules: ['my-mod'],
      });
      expect(listener).toHaveBeenCalledTimes(1);
      registry.setGateState('a', {
         ...closedGateState(),
         allowedPluginModules: ['my-mod'],
      });
      expect(listener).toHaveBeenCalledTimes(1);
      registry.setGateState('a', {
         ...closedGateState(),
         allowedPluginModules: [],
      });
      expect(listener).toHaveBeenCalledTimes(2);
   });

   it('notifies when the allowed modules are reordered', () => {
      const { registry, listener } = setup();
      add(registry, 'a', 'agent');
      registry.setGateState('a', {
         ...closedGateState(),
         allowedPluginModules: [
            'mod-a',
            'mod-b',
         ],
      });
      listener.mockClear();
      registry.setGateState('a', {
         ...closedGateState(),
         allowedPluginModules: [
            'mod-b',
            'mod-a',
         ],
      });
      expect(listener).toHaveBeenCalledTimes(1);
   });

   it('stops notifying a listener after it unsubscribes and serves several listeners', () => {
      const registry = createEndpointRegistry();
      const first = vi.fn();
      const second = vi.fn();
      const stop = registry.subscribe(first);
      registry.subscribe(second);
      add(registry, 's1', 'human');
      stop();
      add(registry, 's2', 'human');
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(2);
   });
});

describe('createEndpointRegistry warning count', () => {
   it('warns past 64 endpoints', () => {
      expect(ENDPOINTS_WARN).toBe(64);
   });

   it('registers a 65th endpoint, notifies for it and logs one line for it', () => {
      /** @type {string[]} Log lines. */
      const logs = [];
      const registry = createEndpointRegistry(Date.now, (line) => logs.push(line));
      const listener = vi.fn();
      registry.subscribe(listener);
      const identity = validateIdentify(identify()).identity;
      for (let i = 0; i < ENDPOINTS_WARN; i++) {
         registry.register(`s${i}`, identity);
      }
      expect(logs).toEqual([]);
      listener.mockClear();
      registry.register('extra', identity);
      expect(registry.list()).toHaveLength(65);
      expect(registry.get('extra')).toBeDefined();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(logs).toEqual([
         'Wiretap sidecar | Foundry endpoint extra registered: 65 endpoints are registered, more than the 64 ' +
            'recommended',
      ]);
   });

   it('writes at most 10 endpoint-count lines per minute, then one summary line', () => {
      /** @type {string[]} Log lines. */
      const logs = [];
      /** @type {number} The registry's clock in milliseconds. */
      let clock = 0;
      const registry = createEndpointRegistry(() => clock, (line) => logs.push(line));
      const identity = validateIdentify(identify()).identity;
      // Endpoints 65 to 89 are over the warning count: 25 lines asked for, 10 written.
      for (let i = 0; i < ENDPOINTS_WARN + 25; i++) {
         registry.register(`s${i}`, identity);
      }
      expect(registry.list()).toHaveLength(89);
      expect(logs).toHaveLength(10);
      clock = 60_000;
      registry.register('late', identity);
      expect(logs.slice(10)).toEqual([
         'Wiretap sidecar | 15 further endpoint count warnings suppressed',
         'Wiretap sidecar | Foundry endpoint late registered: 90 endpoints are registered, more than the 64 ' +
            'recommended',
      ]);
   });

   it('logs nothing when a registered socket identifies again past the warning count', () => {
      /** @type {string[]} Log lines. */
      const logs = [];
      const registry = createEndpointRegistry(Date.now, (line) => logs.push(line));
      const identity = validateIdentify(identify()).identity;
      for (let i = 0; i < ENDPOINTS_WARN + 1; i++) {
         registry.register(`s${i}`, identity);
      }
      expect(logs).toHaveLength(1);
      registry.register('s3', {
         ...identity,
         kind: 'agent',
      });
      expect(registry.list().find((e) => e.socketId === 's3').kind).toBe('agent');
      expect(logs).toHaveLength(1);
   });
});

describe('validateIdentify', () => {
   it('accepts a valid GM payload', () => {
      expect(validateIdentify(identify())).toEqual({
         ok: true,
         identity: {
            userId: 'u1',
            userName: 'GM',
            kind: 'human',
            dom: true,
            gateState: closedGateState(),
            settings: defaultBridgeSettings(),
         },
      });
   });

   it('closes every gate when the identify carries no gateState', () => {
      expect(validateIdentify(identify()).identity.gateState).toEqual(closedGateState());
   });

   it('sanitizes the gateState of the identify', () => {
      const hostile = JSON.parse(
         '{"__proto__":{"allowMacroExecution":true},"allowUserWrites":true,"allowFileUpload":"yes","extra":1,' +
            '"allowedPluginModules":["ok",5]}',
      );
      expect(validateIdentify(identify({ gateState: hostile })).identity.gateState).toEqual({
         ...closedGateState(),
         allowUserWrites: true,
         allowedPluginModules: ['ok'],
      });
   });

   it('accepts an identify whose gateState is not an object and closes every gate', () => {
      for (const gateState of ['open', 5, null, [], true]) {
         const result = validateIdentify(identify({ gateState }));
         expect(result.ok).toBe(true);
         expect(result.identity.gateState).toEqual(closedGateState());
      }
   });

   it('refuses a v1 payload without protocolVersion as PROTOCOL_MISMATCH', () => {
      const result = validateIdentify({ userId: 'u', userName: 'GM', isGM: true });
      expect(result.ok).toBe(false);
      expect(result.error.code).toBe(PROTOCOL_MISMATCH);
      expect(result.error.message).toMatch(/reload/i);
   });

   it('speaks protocol 7 and refuses the previous version 6', () => {
      expect(PROTOCOL_VERSION).toBe(7);
      expect(BRIDGE_APPROVAL_ASK).toBe('bridge:approvalAsk');
      expect(validateIdentify(identify({ protocolVersion: 6 })).error.code).toBe(PROTOCOL_MISMATCH);
   });

   it('refuses a wrong protocolVersion', () => {
      expect(validateIdentify(identify({ protocolVersion: 2 })).error.code).toBe(PROTOCOL_MISMATCH);
   });

   it('refuses a non-object payload', () => {
      expect(validateIdentify(undefined).error.code).toBe(PROTOCOL_MISMATCH);
      expect(validateIdentify('x').error.code).toBe(PROTOCOL_MISMATCH);
   });

   it('refuses a current-version payload with a malformed field as PROTOCOL_MISMATCH', () => {
      expect(validateIdentify(identify({ kind: 'robot' })).error.code).toBe(PROTOCOL_MISMATCH);
      expect(validateIdentify(identify({ dom: 'yes' })).error.code).toBe(PROTOCOL_MISMATCH);
      expect(validateIdentify(identify({ userId: 5 })).error.code).toBe(PROTOCOL_MISMATCH);
      expect(validateIdentify(identify({ isGM: 'true' })).error.code).toBe(PROTOCOL_MISMATCH);
   });

   it('accepts a userId of 64 bytes and a userName of 128 bytes', () => {
      expect(validateIdentify(identify({ userId: 'u'.repeat(64), userName: 'n'.repeat(128) })).ok).toBe(true);
   });

   it('refuses a userId over 64 bytes and a userName over 128 bytes as PROTOCOL_MISMATCH', () => {
      expect(validateIdentify(identify({ userId: 'u'.repeat(65) })).error.code).toBe(PROTOCOL_MISMATCH);
      expect(validateIdentify(identify({ userName: 'n'.repeat(129) })).error.code).toBe(PROTOCOL_MISMATCH);
   });

   it('counts bytes, not characters, for the identify limits', () => {
      expect(validateIdentify(identify({ userName: 'é'.repeat(64) })).ok).toBe(true);
      expect(validateIdentify(identify({ userName: 'é'.repeat(65) })).error.code).toBe(PROTOCOL_MISMATCH);
   });

   it('refuses a non-GM as NOT_GM', () => {
      const result = validateIdentify(identify({ isGM: false }));
      expect(result.ok).toBe(false);
      expect(result.error.code).toBe(NOT_GM);
   });
});

describe('truncateUtf8', () => {
   it('returns text within the limit unchanged', () => {
      expect(truncateUtf8('short', 512)).toBe('short');
   });

   it('truncates to at most the limit in bytes including the ellipsis marker', () => {
      const out = truncateUtf8('x'.repeat(2000), 512);
      expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(512);
      expect(out.endsWith('…')).toBe(true);
   });

   it('never splits a multi-byte character', () => {
      const out = truncateUtf8('é'.repeat(1000), 512);
      expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(512);
      expect(out).not.toContain('�');
   });

   it.each([
      ['2-byte', 'é'],
      ['3-byte', '€'],
      ['4-byte', '😀'],
   ])('stays within the limit and valid UTF-8 for every limit on %s characters', (_label, char) => {
      for (let maxBytes = 0; maxBytes <= 40; maxBytes++) {
         const out = truncateUtf8(char.repeat(30), maxBytes);
         expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(maxBytes);
         expect(out).not.toContain('�');
         expect(Buffer.from(out, 'utf8').toString('utf8')).toBe(out);
      }
   });

   it('returns an empty string for a limit below the ellipsis size', () => {
      expect(truncateUtf8('x'.repeat(100), 0)).toBe('');
      expect(truncateUtf8('x'.repeat(100), 2)).toBe('');
      expect(truncateUtf8('x'.repeat(100), -5)).toBe('');
   });

   it('returns just the ellipsis for a limit equal to the ellipsis size', () => {
      expect(truncateUtf8('x'.repeat(100), 3)).toBe('…');
   });

   it('returns text that already fits unchanged even for a tiny limit', () => {
      expect(truncateUtf8('ab', 2)).toBe('ab');
   });
});

describe('normalizeAckError', () => {
   it('defaults the code to OP_FAILED when the client gives none', () => {
      const err = normalizeAckError({ ok: false, error: { message: 'bad type' } });
      expect(err).toBeInstanceOf(BridgeError);
      expect(err.code).toBe(OP_FAILED);
      expect(err.message).toBe('bad type');
   });

   it('keeps a client-sent GATE_DENIED code and bounds its message to 512 bytes', () => {
      const err = normalizeAckError({ ok: false, error: { code: GATE_DENIED, message: 'g'.repeat(2000) } });
      expect(err.code).toBe(GATE_DENIED);
      expect(Buffer.byteLength(err.message, 'utf8')).toBeLessThanOrEqual(512);
   });

   it('keeps a client-supplied code', () => {
      expect(normalizeAckError({ ok: false, error: { code: 'INVALID_TYPE', message: 'm' } }).code).toBe('INVALID_TYPE');
   });

   it.each([
      NO_ENDPOINT,
      ENDPOINT_TIMEOUT,
      ENDPOINT_GONE,
      ENDPOINT_UNAVAILABLE,
      PROTOCOL_MISMATCH,
      NOT_GM,
      TOOL_GONE,
      ...BACKUP_SIDECAR_CODES,
   ])(
      'turns the reserved protocol code %s from a client into OP_FAILED',
      (code) => {
         expect(normalizeAckError({ ok: false, error: { code, message: 'm' } }).code).toBe(OP_FAILED);
      },
   );

   it.each([
      ['a null ack', null],
      ['an ack with a string error', { ok: false, error: 'boom' }],
      ['an ack with an array error', { ok: false, error: ['a', 'b'] }],
      ['an ack with a numeric message', { ok: false, error: { message: 42 } }],
      ['an ack with non-array failures', { ok: false, error: { message: 'm', failures: 'nope' } }],
      ['an ok:true ack read as a failure', { ok: true }],
   ])('survives %s', (_label, ack) => {
      const err = normalizeAckError(ack);
      expect(err).toBeInstanceOf(BridgeError);
      expect(err.code).toBe(OP_FAILED);
      expect(err.message.length).toBeGreaterThan(0);
      expect(err.failures).toBeUndefined();
   });

   it('uses a string error as the message', () => {
      expect(normalizeAckError({ ok: false, error: 'boom' }).message).toBe('boom');
   });

   it('falls back to OP_FAILED for a malformed code', () => {
      expect(normalizeAckError({ ok: false, error: { code: 'x'.repeat(500), message: 'm' } }).code).toBe(OP_FAILED);
   });

   it('truncates a long message to 512 bytes', () => {
      const err = normalizeAckError({ ok: false, error: { message: 'x'.repeat(5000) } });
      expect(Buffer.byteLength(err.message, 'utf8')).toBeLessThanOrEqual(512);
   });

   it('caps 50 failures at 10 and carries the true total in failureCount', () => {
      const failures = Array.from({ length: 50 }, (_, i) => ({ path: `system.f${i}`, message: `bad ${i}` }));
      const err = normalizeAckError({ ok: false, error: { message: 'invalid', failures } });
      expect(err.failures).toHaveLength(10);
      expect(err.failures[0]).toEqual({ path: 'system.f0', message: 'bad 0' });
      expect(err.failureCount).toBe(50);
   });

   it('truncates an oversized failure message and path to 512 bytes', () => {
      const failures = [{ path: 'p'.repeat(2000), message: 'm'.repeat(2000) }];
      const err = normalizeAckError({ ok: false, error: { message: 'invalid', failures } });
      expect(Buffer.byteLength(err.failures[0].path, 'utf8')).toBeLessThanOrEqual(512);
      expect(Buffer.byteLength(err.failures[0].message, 'utf8')).toBeLessThanOrEqual(512);
   });

   it('honours a client-reported failureCount larger than the failures it sent', () => {
      const err = normalizeAckError({
         ok: false,
         error: { message: 'invalid', failures: [{ path: 'a', message: 'b' }], failureCount: 40 },
      });
      expect(err.failureCount).toBe(40);
   });

   it('reads the documents written before the failure, at most the listed bound, with the count the client reports',
      () => {
         /** @type {string[]} More uuids than a write log line lists. */
         const uuids = Array.from({ length: WRITE_LOG_UUIDS_MAX + 5 }, (unused, index) => `Actor.MOCK${index}`);
         const err = normalizeAckError({
            ok: false,
            error: {
               code: 'WRITE_NOT_APPLIED',
               message: 'm',
               [WRITTEN_UUIDS_KEY]: [
                  5,
                  ...uuids,
               ],
               writtenCount: 400,
            },
         });
         expect(err.written).toEqual({
            uuids: uuids.slice(0, WRITE_LOG_UUIDS_MAX),
            count: 400,
         });
         expect(formatBridgeError(err)).toBe('WRITE_NOT_APPLIED: m');
      });

   it('counts the uuids it was sent when the client reports no usable count, and names none without a list', () => {
      expect(normalizeAckError({
         ok: false,
         error: {
            message: 'm',
            [WRITTEN_UUIDS_KEY]: ['Actor.MOCK1'],
            writtenCount: 'many',
         },
      }).written).toEqual({
         uuids: ['Actor.MOCK1'],
         count: 1,
      });
      expect(normalizeAckError({
         ok: false,
         error: { message: 'm' },
      }).written).toBeUndefined();
   });

   it('survives an ack with no error object', () => {
      const err = normalizeAckError(undefined);
      expect(err.code).toBe(OP_FAILED);
      expect(err.message.length).toBeGreaterThan(0);
   });
});

describe('formatBridgeError', () => {
   it('formats <code>: <message>', () => {
      expect(formatBridgeError(new BridgeError(OP_FAILED, 'bad type'))).toBe('OP_FAILED: bad type');
   });

   it('lists the failures that fit, one per line, with (+N more) after the last one for the rest', () => {
      const failures = Array.from({ length: 50 }, (_, i) => ({ path: `p${i}`, message: 'm' }));
      const err = normalizeAckError({ ok: false, error: { message: 'invalid', failures } });
      const lines = formatBridgeError(err).split('\n');
      expect(lines[0]).toBe('OP_FAILED: invalid');
      expect(lines.slice(1, 10)).toEqual(Array.from({ length: 9 }, (_, i) => `p${i}: m`));
      expect(lines[10]).toBe('p9: m (+40 more)');
   });

   it('adds no suffix when every failure fits', () => {
      const err = normalizeAckError({
         ok: false,
         error: { message: 'invalid', failures: [{ path: 'a', message: 'b' }] },
      });
      expect(formatBridgeError(err)).toBe('OP_FAILED: invalid\na: b');
   });

   it('keeps the whole text within 512 bytes and counts the failures that do not fit as more', () => {
      const failures = Array.from({ length: 10 }, (_, i) => ({ path: `field${i}`, message: 'm'.repeat(100) }));
      const text = formatBridgeError(new BridgeError(OP_FAILED, 'invalid', failures, 10));
      expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(512);
      const shown = text.split('\n').length - 1;
      expect(shown).toBeGreaterThan(0);
      expect(shown).toBeLessThan(10);
      expect(text.endsWith(` (+${10 - shown} more)`)).toBe(true);
   });

   it('stays within 512 bytes when the message alone fills the budget, keeping the (+N more) suffix', () => {
      const failures = [{ path: 'a', message: 'b' }];
      const text = formatBridgeError(new BridgeError(OP_FAILED, 'x'.repeat(512), failures, 5));
      expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(512);
      expect(text.endsWith(' (+5 more)')).toBe(true);
   });

   it('truncates a message that alone exceeds the budget when there are no failures', () => {
      const text = formatBridgeError(new BridgeError(OP_FAILED, 'x'.repeat(512)));
      expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(512);
      expect(text.startsWith('OP_FAILED: x')).toBe(true);
   });
});

describe('createRouter', () => {
   /**
    * Build a router over a registry with a recording transport.
    * @param {Array<[string, string]>} endpoints - `[socketId, kind]` pairs registered in order.
    * @param {(socketId: string, payload: object) => Promise<unknown>} [respond] - The transport response.
    * @returns {{ router: object, registry: object, sent: object[] }} The router, registry and sent log.
    */
   function setup(endpoints, respond = async () => ({ ok: true, result: { done: true } })) {
      const registry = createEndpointRegistry();
      endpoints.forEach(([id, kind]) => add(registry, id, kind));
      const sent = [];
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async (socketId, payload) => {
            sent.push({ socketId, payload });
            return respond(socketId, payload);
         },
         ping: async () => undefined,
         log: () => undefined,
         newRequestId: () => 'req-1',
      });
      return { router, registry, sent };
   }

   it('exports the default order as one constant', () => {
      expect(ROUTE_ORDER).toEqual(['agent', 'human']);
   });

   it('reports the gate state of the endpoint a call would reach', () => {
      const { router, registry } = setup([['h', 'human'], ['a', 'agent']]);
      registry.setGateState('h', { ...closedGateState(), allowUserWrites: true });
      registry.setGateState('a', { ...closedGateState(), allowMacroExecution: true });
      expect(router.gateState().allowMacroExecution).toBe(true);
      expect(router.gateState().allowUserWrites).toBe(false);
      expect(router.gateState({ endpoint: 'human' }).allowUserWrites).toBe(true);
      expect(router.gateState({ endpoint: 'agent' }).allowMacroExecution).toBe(true);
   });

   it('reports every gate closed when no healthy endpoint is eligible', () => {
      const { router, registry } = setup([['h', 'human']]);
      registry.setGateState('h', { ...closedGateState(), allowUserWrites: true });
      expect(router.gateState({ endpoint: 'agent' })).toEqual(closedGateState());
      registry.setHealth('h', 'unresponsive');
      expect(router.gateState()).toEqual(closedGateState());
      expect(setup([]).router.gateState()).toEqual(closedGateState());
   });

   it('returns a copy of the gate state that cannot change the stored snapshot', () => {
      const { router, registry } = setup([['h', 'human']]);
      registry.setGateState('h', { ...closedGateState(), allowedPluginModules: ['m'] });
      const copy = router.gateState();
      copy.allowMacroExecution = true;
      copy.allowedPluginModules.push('x');
      expect(router.gateState().allowMacroExecution).toBe(false);
      expect(router.gateState().allowedPluginModules).toEqual(['m']);
   });

   describe('requireGate', () => {
      /**
       * Open a boolean gate on a registered endpoint.
       * @param {object} registry - The endpoint registry to modify.
       * @param {string} socketId - The endpoint's socket id.
       * @param {string} gate - The gate to open.
       * @returns {void}
       */
      function open(registry, socketId, gate) {
         registry.setGateState(socketId, { ...closedGateState(), [gate]: true });
      }

      it('throws GATE_DENIED before sending when the picked endpoint has the gate closed', async () => {
         const { router, sent } = setup([['a', 'agent']]);
         const rejection = router.invoke(OP_CALL_TOOL, {}, { requireGate: { gate: 'allowMacroExecution' } });
         await expect(rejection).rejects.toMatchObject({ name: 'BridgeError', code: GATE_DENIED });
         await rejection.catch((error) => {
            expect(error.message).toContain('allowMacroExecution');
            expect(Buffer.byteLength(error.message, 'utf8')).toBeLessThanOrEqual(256);
         });
         expect(sent).toEqual([]);
      });

      it('sends to the same endpoint whose snapshot opened the gate', async () => {
         const { router, registry, sent } = setup([['h', 'human'], ['a', 'agent']]);
         open(registry, 'a', 'allowMacroExecution');
         await router.invoke(OP_CALL_TOOL, {}, { requireGate: { gate: 'allowMacroExecution' } });
         expect(sent.map((entry) => entry.socketId)).toEqual(['a']);
      });

      it('judges the picked endpoint only: an open gate on another endpoint does not help', async () => {
         const { router, registry, sent } = setup([['h', 'human'], ['a', 'agent']]);
         open(registry, 'h', 'allowMacroExecution');
         await expect(
            router.invoke(OP_CALL_TOOL, {}, { requireGate: { gate: 'allowMacroExecution' } }),
         ).rejects.toMatchObject({ code: GATE_DENIED });
         expect(sent).toEqual([]);
      });

      it('cannot be split from the send by an endpoint change after the call starts', async () => {
         const { router, registry, sent } = setup([['a', 'agent'], ['h', 'human']]);
         open(registry, 'a', 'allowMacroExecution');
         const pending = router.invoke(OP_CALL_TOOL, {}, { requireGate: { gate: 'allowMacroExecution' } });
         // The pick and the gate check ran synchronously inside invoke; these changes come too late to matter.
         registry.setGateState('a', closedGateState());
         registry.remove('a');
         add(registry, 'a2', 'agent');
         await pending;
         expect(sent.map((entry) => entry.socketId)).toEqual(['a']);
      });

      it('skips an unresponsive endpoint and judges the next healthy one', async () => {
         const { router, registry, sent } = setup([['a1', 'agent'], ['a2', 'agent']]);
         open(registry, 'a1', 'allowFileUpload');
         registry.setHealth('a1', 'unresponsive');
         await expect(
            router.invoke(OP_CALL_TOOL, {}, { requireGate: { gate: 'allowFileUpload' } }),
         ).rejects.toMatchObject({ code: GATE_DENIED });
         expect(sent).toEqual([]);
      });

      it('honours the endpoint override when judging the gate', async () => {
         const { router, registry, sent } = setup([['h', 'human'], ['a', 'agent']]);
         open(registry, 'h', 'allowUserWrites');
         await router.invoke(OP_CALL_TOOL, {}, { endpoint: 'human', requireGate: { gate: 'allowUserWrites' } });
         expect(sent.map((entry) => entry.socketId)).toEqual(['h']);
         await expect(
            router.invoke(OP_CALL_TOOL, {}, { endpoint: 'agent', requireGate: { gate: 'allowUserWrites' } }),
         ).rejects.toMatchObject({ code: GATE_DENIED });
      });

      it('reports NO_ENDPOINT, not GATE_DENIED, when nothing is connected', async () => {
         const { router } = setup([]);
         await expect(
            router.invoke(OP_CALL_TOOL, {}, { requireGate: { gate: 'allowMacroExecution' } }),
         ).rejects.toMatchObject({ code: NO_ENDPOINT });
      });

      it('reports ENDPOINT_UNAVAILABLE, not GATE_DENIED, when every endpoint is unresponsive', async () => {
         const { router, registry } = setup([['a', 'agent']]);
         registry.setHealth('a', 'unresponsive');
         await expect(
            router.invoke(OP_CALL_TOOL, {}, { requireGate: { gate: 'allowMacroExecution' } }),
         ).rejects.toMatchObject({ code: ENDPOINT_UNAVAILABLE });
      });

      it('requires the module id to be listed for the plugin module gate', async () => {
         const { router, registry, sent } = setup([['a', 'agent']]);
         registry.setGateState('a', { ...closedGateState(), allowedPluginModules: ['my-module'] });
         await router.invoke(OP_CALL_TOOL, {}, {
            requireGate: { gate: 'allowedPluginModules', moduleId: 'my-module' },
         });
         expect(sent).toHaveLength(1);
         await expect(
            router.invoke(OP_CALL_TOOL, {}, { requireGate: { gate: 'allowedPluginModules', moduleId: 'other' } }),
         ).rejects.toMatchObject({ code: GATE_DENIED });
         await expect(
            router.invoke(OP_CALL_TOOL, {}, { requireGate: { gate: 'allowedPluginModules' } }),
         ).rejects.toMatchObject({ code: GATE_DENIED });
         expect(sent).toHaveLength(1);
      });

      it('denies an unknown gate name', async () => {
         const { router, sent } = setup([['a', 'agent']]);
         await expect(
            router.invoke(OP_CALL_TOOL, {}, { requireGate: { gate: 'allowUserWrites' } }),
         ).rejects.toMatchObject({ code: GATE_DENIED });
         expect(sent).toEqual([]);
      });

      it('does not gate a call that sets no requireGate', async () => {
         const { router, sent } = setup([['a', 'agent']]);
         await router.invoke(OP_CALL_TOOL, {});
         expect(sent).toHaveLength(1);
      });
   });

   it('prefers an agent endpoint over an earlier human endpoint', async () => {
      const { router, sent } = setup([['h', 'human'], ['a', 'agent']]);
      await router.invoke(OP_CALL_TOOL, { name: 'Bob' });
      expect(sent[0].socketId).toBe('a');
   });

   it('falls back to a human endpoint when no agent is registered', async () => {
      const { router, sent } = setup([['h', 'human']]);
      await router.invoke(OP_CALL_TOOL, {});
      expect(sent[0].socketId).toBe('h');
   });

   it('uses insertion order between endpoints of the same kind', async () => {
      const { router, sent } = setup([['a1', 'agent'], ['a2', 'agent']]);
      await router.invoke(OP_CALL_TOOL, {});
      expect(sent[0].socketId).toBe('a1');
   });

   it('sends { op, params, requestId } and resolves with the ack result', async () => {
      const { router, sent } = setup([['h', 'human']]);
      await expect(router.invoke(OP_CALL_TOOL, { name: 'Bob' })).resolves.toEqual({ done: true });
      expect(sent[0].payload).toEqual({ op: OP_CALL_TOOL, params: { name: 'Bob' }, requestId: 'req-1' });
   });

   it('generates a distinct UUID requestId per invocation by default', async () => {
      const registry = createEndpointRegistry();
      add(registry, 'h', 'human');
      const ids = [];
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async (_id, payload) => {
            ids.push(payload.requestId);
            return { ok: true, result: null };
         },
         log: () => undefined,
      });
      await router.invoke('x', {});
      await router.invoke('x', {});
      expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(ids[1]).not.toBe(ids[0]);
   });

   it('restricts an endpoint override to that kind with no fallback', async () => {
      const { router, sent } = setup([['h', 'human']]);
      await expect(router.invoke(OP_CALL_TOOL, {}, { endpoint: 'agent' })).rejects.toMatchObject({
         code: NO_ENDPOINT,
      });
      expect(sent).toEqual([]);
   });

   it('routes an override to the requested kind even when the other kind is preferred', async () => {
      const { router, sent } = setup([['a', 'agent'], ['h', 'human']]);
      await router.invoke(OP_CALL_TOOL, {}, { endpoint: 'human' });
      expect(sent[0].socketId).toBe('h');
   });

   it('rejects with NO_ENDPOINT, within 256 bytes, naming the fix, when nothing is registered', async () => {
      const { router } = setup([]);
      const err = await router.invoke(OP_CALL_TOOL, {}).catch((e) => e);
      expect(err).toBeInstanceOf(BridgeError);
      expect(err.code).toBe(NO_ENDPOINT);
      expect(Buffer.byteLength(err.message, 'utf8')).toBeLessThanOrEqual(256);
      expect(err.message).toMatch(/GM tab/);
      expect(err.message).toMatch(/agent/);
   });

   it('keeps the NO_ENDPOINT message within 256 bytes for an override', async () => {
      const { router } = setup([]);
      const err = await router.invoke(OP_CALL_TOOL, {}, { endpoint: 'agent' }).catch((e) => e);
      expect(Buffer.byteLength(err.message, 'utf8')).toBeLessThanOrEqual(256);
   });

   it('maps an EndpointTimeoutError from the transport to ENDPOINT_TIMEOUT', async () => {
      const { router } = setup([['h', 'human']], async () => {
         throw new EndpointTimeoutError('operation has timed out');
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
   });

   it('maps any other transport rejection to ENDPOINT_GONE and logs the cause, not ENDPOINT_TIMEOUT', async () => {
      const lines = [];
      const registry = createEndpointRegistry();
      add(registry, 'h', 'human');
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async () => {
            throw new Error('emit blew up');
         },
         log: (line) => lines.push(line),
         newRequestId: () => 'req-3',
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_GONE });
      expect(lines.some((line) => line.includes('req-3') && line.includes('emit blew up'))).toBe(true);
   });

   it('logs a non-Error transport rejection as its string form', async () => {
      const lines = [];
      const registry = createEndpointRegistry();
      add(registry, 'h', 'human');
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async () => {
            throw 'plain string';
         },
         log: (line) => lines.push(line),
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_GONE });
      expect(lines.some((line) => line.includes('plain string'))).toBe(true);
   });

   it('maps an EndpointGoneError from the transport to ENDPOINT_GONE and logs the cause', async () => {
      const lines = [];
      const registry = createEndpointRegistry();
      add(registry, 'h', 'human');
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async () => {
            throw new EndpointGoneError('socket disconnected');
         },
         log: (line) => lines.push(line),
         newRequestId: () => 'req-2',
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_GONE });
      expect(lines.some((line) => line.includes('req-2') && line.includes('socket disconnected'))).toBe(true);
   });

   it.each([
      ['null', null],
      ['undefined', undefined],
      ['a string', 'ok'],
   ])('rejects with OP_FAILED when the ack is %s', async (_label, ack) => {
      const { router } = setup([['h', 'human']], async () => ack);
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: OP_FAILED });
   });

   it('resolves undefined for an ok:true ack without a result (the caller validates the result)', async () => {
      const { router } = setup([['h', 'human']], async () => ({ ok: true }));
      await expect(router.invoke(OP_CALL_TOOL, {})).resolves.toBeUndefined();
   });

   it('rejects with a normalized BridgeError when the client acks ok:false', async () => {
      const { router } = setup([['h', 'human']], async () => ({ ok: false, error: { message: 'Unknown type' } }));
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({
         code: OP_FAILED,
         message: 'Unknown type',
      });
   });

   it('stops routing to an endpoint once it is removed from the registry', async () => {
      const { router, registry, sent } = setup([['a', 'agent'], ['h', 'human']]);
      registry.remove('a');
      await router.invoke(OP_CALL_TOOL, {});
      expect(sent[0].socketId).toBe('h');
   });

   it('logs the requestId on dispatch', async () => {
      const lines = [];
      const registry = createEndpointRegistry();
      add(registry, 'h', 'human');
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async () => ({ ok: true, result: null }),
         log: (line) => lines.push(line),
         newRequestId: () => 'req-9',
      });
      await router.invoke('x', {});
      expect(lines.some((line) => line.includes('req-9'))).toBe(true);
   });
});

describe('createRouter endpoint health', () => {
   /** @type {object[]} The routers created by the current test, disposed afterwards. */
   let routers = [];

   beforeEach(() => {
      vi.useFakeTimers();
   });

   afterEach(() => {
      routers.forEach((router) => router.dispose());
      routers = [];
      vi.useRealTimers();
   });

   /**
    * Build a router whose transport times out for the sockets listed in `silent` and whose ping is controllable.
    * @param {Array<[string, string]>} endpoints - `[socketId, kind]` pairs registered in order.
    * @param {object} [options] - `silent`: socket ids whose invocations time out; `ping`: the ping implementation.
    * @returns {{ router: object, registry: object, sent: string[], pings: string[], lines: string[] }} The parts.
    */
   function setup(endpoints, options = {}) {
      const silent = new Set(options.silent ?? []);
      const registry = createEndpointRegistry();
      endpoints.forEach(([id, kind]) => add(registry, id, kind));
      const sent = [];
      const pings = [];
      const lines = [];
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async (socketId) => {
            sent.push(socketId);
            if (silent.has(socketId)) {
               throw new EndpointTimeoutError('operation has timed out');
            }
            return { ok: true, result: { who: socketId } };
         },
         ping: async (socketId) => {
            pings.push(socketId);
            return (options.ping ?? (async () => undefined))(socketId);
         },
         log: (line) => lines.push(line),
         newRequestId: () => 'req-h',
      });
      routers.push(router);
      return { router, registry, sent, pings, lines };
   }

   /**
    * Make a ping implementation that rejects until `state.up` is true.
    * @param {{ up: boolean }} state - The switch the ping reads.
    * @returns {(socketId: string) => Promise<void>} The ping implementation.
    */
   function switchablePing(state) {
      return async () => {
         if (!state.up) {
            throw new EndpointTimeoutError('ping timed out');
         }
      };
   }

   it('keeps routing to the same agent when the ping after a timeout is acked', async () => {
      const { router, registry, sent, pings } = setup([['a', 'agent'], ['h', 'human']], { silent: ['a'] });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      expect(pings).toEqual(['a']);
      expect(registry.get('a').health).toBe('healthy');
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      expect(sent).toEqual(['a', 'a']);
      expect(vi.getTimerCount()).toBe(0);
   });

   it('routes the next call to the human at once when the ping after a timeout fails', async () => {
      const { router, registry, sent } = setup([['a', 'agent'], ['h', 'human']], {
         silent: ['a'],
         ping: switchablePing({ up: false }),
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      expect(registry.get('a').health).toBe('unresponsive');
      await expect(router.invoke(OP_CALL_TOOL, {})).resolves.toEqual({ who: 'h' });
      expect(sent).toEqual(['a', 'h']);
   });

   it('marks the endpoint unresponsive when the ping transport fails with any error', async () => {
      const { router, registry } = setup([['a', 'agent']], {
         silent: ['a'],
         ping: async () => {
            throw new EndpointGoneError('socket gone');
         },
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      expect(registry.get('a').health).toBe('unresponsive');
   });

   it('does not probe after a non-timeout transport failure', async () => {
      const registry = createEndpointRegistry();
      add(registry, 'a', 'agent');
      const pings = [];
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async () => {
            throw new EndpointGoneError('socket disconnected');
         },
         ping: async (socketId) => {
            pings.push(socketId);
         },
         log: () => undefined,
      });
      routers.push(router);
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_GONE });
      expect(pings).toEqual([]);
   });

   it('fails at once with ENDPOINT_UNAVAILABLE within 256 bytes when every endpoint is unresponsive', async () => {
      const { router, sent } = setup([['a', 'agent']], { silent: ['a'], ping: switchablePing({ up: false }) });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      const err = await router.invoke(OP_CALL_TOOL, {}).catch((e) => e);
      expect(err).toBeInstanceOf(BridgeError);
      expect(err.code).toBe(ENDPOINT_UNAVAILABLE);
      expect(Buffer.byteLength(err.message, 'utf8')).toBeLessThanOrEqual(256);
      expect(err.message).toMatch(/reload/i);
      expect(sent).toEqual(['a']);
   });

   it('gives ENDPOINT_UNAVAILABLE, not a human fallback, for an unresponsive agent override', async () => {
      const { router, sent } = setup([['a', 'agent'], ['h', 'human']], {
         silent: ['a'],
         ping: switchablePing({ up: false }),
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      const err = await router.invoke(OP_CALL_TOOL, {}, { endpoint: 'agent' }).catch((e) => e);
      expect(err.code).toBe(ENDPOINT_UNAVAILABLE);
      expect(Buffer.byteLength(err.message, 'utf8')).toBeLessThanOrEqual(256);
      expect(sent).toEqual(['a']);
   });

   it('keeps NO_ENDPOINT for an override of a kind that is not connected', async () => {
      const { router } = setup([['a', 'agent']], { silent: ['a'], ping: switchablePing({ up: false }) });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      await expect(router.invoke(OP_CALL_TOOL, {}, { endpoint: 'human' })).rejects.toMatchObject({
         code: NO_ENDPOINT,
      });
   });

   it('picks the second agent for an agent override when the first is unresponsive', async () => {
      const { router, sent } = setup([['a1', 'agent'], ['a2', 'agent']], {
         silent: ['a1'],
         ping: switchablePing({ up: false }),
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      await expect(router.invoke(OP_CALL_TOOL, {}, { endpoint: 'agent' })).resolves.toEqual({ who: 'a2' });
      expect(sent).toEqual(['a1', 'a2']);
   });

   it('probes an unresponsive endpoint every 5 seconds and restores routing on a ping ack', async () => {
      const state = { up: false };
      const { router, registry, pings } = setup([['a', 'agent'], ['h', 'human']], {
         silent: ['a'],
         ping: switchablePing(state),
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      expect(pings).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(pings).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(pings).toHaveLength(2);
      expect(registry.get('a').health).toBe('unresponsive');
      state.up = true;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(pings).toHaveLength(3);
      expect(registry.get('a').health).toBe('healthy');
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(pings).toHaveLength(3);
      expect(registry.firstOfKind('agent')?.socketId).toBe('a');
   });

   it('keeps one probe in flight per endpoint while a ping has not settled', async () => {
      let first = true;
      const { router, pings } = setup([['a', 'agent']], {
         silent: ['a'],
         ping: async () => {
            if (first) {
               first = false;
               throw new EndpointTimeoutError('ping timed out');
            }
            return new Promise(() => undefined);
         },
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(pings).toEqual(['a', 'a']);
   });

   it('starts one probe for concurrent timeouts on the same endpoint', async () => {
      const { router, pings, registry } = setup([['a', 'agent']], {
         silent: ['a'],
         ping: switchablePing({ up: false }),
      });
      const results = await Promise.all([
         router.invoke(OP_CALL_TOOL, {}).catch((e) => e),
         router.invoke(OP_CALL_TOOL, {}).catch((e) => e),
         router.invoke(OP_CALL_TOOL, {}).catch((e) => e),
      ]);
      expect(results.map((e) => e.code)).toEqual([ENDPOINT_TIMEOUT, ENDPOINT_TIMEOUT, ENDPOINT_TIMEOUT]);
      expect(pings).toEqual(['a']);
      expect(registry.get('a').health).toBe('unresponsive');
      expect(vi.getTimerCount()).toBe(1);
   });

   it('sends a timed-out call exactly once and never retries it on another endpoint', async () => {
      const { router, sent } = setup([['a', 'agent'], ['h', 'human']], {
         silent: ['a'],
         ping: switchablePing({ up: false }),
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sent).toEqual(['a']);
   });

   it('words ENDPOINT_TIMEOUT as possibly applied, within 512 bytes', async () => {
      const { router } = setup([['a', 'agent']], { silent: ['a'] });
      const err = await router.invoke(OP_CALL_TOOL, {}).catch((e) => e);
      expect(err.message).toBe(
         'Foundry did not respond in 10 s; the operation may still have applied. Check before retrying.',
      );
      expect(Buffer.byteLength(err.message, 'utf8')).toBeLessThanOrEqual(512);
   });

   it('keeps an unresponsive endpoint skipped and its single probe when it identifies again', async () => {
      const state = { up: false };
      const { router, registry, pings, sent } = setup([['a', 'agent'], ['h', 'human']], {
         silent: ['a'],
         ping: switchablePing(state),
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      add(registry, 'a', 'agent');
      expect(registry.get('a').health).toBe('unresponsive');
      expect(registry.firstOfKind('agent')).toBeUndefined();
      await expect(router.invoke(OP_CALL_TOOL, {})).resolves.toEqual({ who: 'h' });
      expect(sent).toEqual(['a', 'h']);
      expect(vi.getTimerCount()).toBe(1);
      state.up = true;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(pings).toEqual(['a', 'a']);
      expect(registry.get('a').health).toBe('healthy');
      expect(vi.getTimerCount()).toBe(0);
   });

   it('stops the probe of an endpoint that forget() reports gone', async () => {
      const { router, registry, pings } = setup([['a', 'agent']], {
         silent: ['a'],
         ping: switchablePing({ up: false }),
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      expect(vi.getTimerCount()).toBe(1);
      registry.remove('a');
      router.forget('a');
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(pings).toEqual(['a']);
   });

   it('starts no probe when the endpoint is forgotten while its first ping is in flight', async () => {
      /** @type {(reason: Error) => void} Fails the in-flight first ping. */
      let failPing;
      const { router, registry } = setup([['a', 'agent']], {
         silent: ['a'],
         ping: () =>
            new Promise((_resolve, reject) => {
               failPing = reject;
            }),
      });
      const call = router.invoke(OP_CALL_TOOL, {}).catch((e) => e);
      await vi.advanceTimersByTimeAsync(0);
      registry.remove('a');
      router.forget('a');
      failPing(new EndpointGoneError('gone'));
      expect((await call).code).toBe(ENDPOINT_TIMEOUT);
      expect(vi.getTimerCount()).toBe(0);
   });

   it('leaves no timer and no later state change when disposed while the first ping is in flight', async () => {
      /** @type {(reason: Error) => void} Fails the in-flight first ping. */
      let failPing;
      const { router, registry, pings, lines } = setup([['a', 'agent']], {
         silent: ['a'],
         ping: () =>
            new Promise((_resolve, reject) => {
               failPing = reject;
            }),
      });
      const call = router.invoke(OP_CALL_TOOL, {}).catch((e) => e);
      await vi.advanceTimersByTimeAsync(0);
      expect(pings).toEqual(['a']);
      router.dispose();
      const logged = lines.length;
      failPing(new EndpointTimeoutError('ping timed out'));
      expect((await call).code).toBe(ENDPOINT_TIMEOUT);
      expect(vi.getTimerCount()).toBe(0);
      expect(registry.get('a').health).toBe('healthy');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(pings).toEqual(['a']);
      expect(lines.slice(logged).filter((line) => line.includes('unresponsive'))).toEqual([]);
   });

   it('clears every probe and starts no new one after dispose', async () => {
      const { router, pings } = setup([['a1', 'agent'], ['a2', 'agent']], {
         silent: ['a1', 'a2'],
         ping: switchablePing({ up: false }),
      });
      await expect(router.invoke(OP_CALL_TOOL, {}, { endpoint: 'agent' })).rejects.toMatchObject({
         code: ENDPOINT_TIMEOUT,
      });
      await expect(router.invoke(OP_CALL_TOOL, {}, { endpoint: 'agent' })).rejects.toMatchObject({
         code: ENDPOINT_TIMEOUT,
      });
      expect(vi.getTimerCount()).toBe(2);
      router.dispose();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(pings).toEqual(['a1', 'a2']);
   });

   it('schedules probes through the injected timers at a 5000 ms interval and clears them', async () => {
      const registry = createEndpointRegistry();
      add(registry, 'a', 'agent');
      const calls = [];
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async () => {
            throw new EndpointTimeoutError('operation has timed out');
         },
         ping: async () => {
            throw new EndpointTimeoutError('ping timed out');
         },
         timers: {
            setInterval: (_callback, ms) => {
               calls.push(['set', ms]);
               return 77;
            },
            clearInterval: (handle) => calls.push(['clear', handle]),
         },
         log: () => undefined,
      });
      await expect(router.invoke(OP_CALL_TOOL, {})).rejects.toMatchObject({ code: ENDPOINT_TIMEOUT });
      router.dispose();
      expect(calls).toEqual([['set', 5_000], ['clear', 77]]);
   });
});

describe('createRouter tools', () => {
   /**
    * Build a router over a registry whose endpoints each carry one tool named after their socket.
    * @param {Array<[string, string]>} endpoints - `[socketId, kind]` pairs registered in order.
    * @returns {{ router: ReturnType<typeof createRouter>, registry: ReturnType<typeof createEndpointRegistry> }} The
    * router and the registry it routes over.
    */
   function setup(endpoints) {
      const registry = createEndpointRegistry();
      for (const [id, kind] of endpoints) {
         add(registry, id, kind);
         registry.setTools(id, [
            {
               name: `tool_${id}`,
               description: 'A synthetic tool.',
               shape: {},
               gates: [],
               signature: id,
            },
         ]);
      }
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async () => ({ ok: true }),
         ping: async () => undefined,
         log: () => undefined,
      });
      return { router, registry };
   }

   it('lists the tools of the endpoint a call would reach, agents first', () => {
      const { router } = setup([
         [
            'h',
            'human',
         ],
         [
            'a',
            'agent',
         ],
      ]);
      expect(router.tools().map((entry) => entry.name)).toEqual(['tool_a']);
      expect(router.tools({ endpoint: 'human' }).map((entry) => entry.name)).toEqual(['tool_h']);
      expect(router.tools({ endpoint: 'agent' }).map((entry) => entry.name)).toEqual(['tool_a']);
   });

   it('skips an unresponsive endpoint and lists nothing when none is eligible', () => {
      const { router, registry } = setup([
         [
            'h',
            'human',
         ],
         [
            'a',
            'agent',
         ],
      ]);
      registry.setHealth('a', 'unresponsive');
      expect(router.tools().map((entry) => entry.name)).toEqual(['tool_h']);
      registry.setHealth('h', 'unresponsive');
      expect(router.tools()).toEqual([]);
      expect(router.tools({ endpoint: 'agent' })).toEqual([]);
   });

   it('returns a copy, so the caller cannot change the registered tools', () => {
      const { router, registry } = setup([[
         'h',
         'human',
      ]]);
      router.tools().pop();
      expect(registry.get('h').tools).toHaveLength(1);
   });
});

describe('endpoint skills', () => {
   /**
    * Build a plain registry skill with one SKILL.md file and no powers.
    * @param {string} name - The registered skill name.
    * @param {string} [moduleId] - The owning module's id; omitted for a shipped skill.
    * @returns {object} A skill in the shape the registry stores.
    */
   function skill(name, moduleId) {
      return {
         ...(moduleId === undefined ? {} : { moduleId }),
         name,
         description: 'A synthetic guide.',
         files: [
            {
               path: 'SKILL.md',
               text: `---\nname: ${name}\ndescription: A synthetic guide.\n---\nBody.\n`,
            },
         ],
         sha256: '0'.repeat(64),
         powers: [],
      };
   }

   /**
    * Build a registry skill with one `allowed-tools` power.
    * @param {string} name - The registered skill name.
    * @param {string} [moduleId] - The owning module's id; omitted for a shipped skill.
    * @param {string} sha256 - The version hash the skill carries.
    * @returns {object} A risky skill in the shape the registry stores.
    */
   function risky(name, moduleId, sha256) {
      return {
         ...skill(name, moduleId),
         sha256,
         powers: [
            {
               kind: 'allowed-tools',
               line: 4,
               reason: 'the frontmatter grants tools without a permission prompt',
               snippet: 'allowed-tools: Read',
            },
         ],
      };
   }

   /**
    * Build a registry, a counting listener and a router over it.
    * @returns {{ registry: ReturnType<typeof createEndpointRegistry>, router: ReturnType<typeof createRouter>,
    * listener: import('vitest').Mock }} The pieces.
    */
   function setup() {
      const registry = createEndpointRegistry();
      const listener = vi.fn();
      registry.subscribe(listener);
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async () => ({ ok: true }),
         ping: async () => undefined,
         log: () => undefined,
      });
      return {
         registry,
         router,
         listener,
      };
   }

   /**
    * List the names of the skills a router call returns.
    * @param {object[]} skills - The listed skills.
    * @returns {string[]} Their names in order.
    */
   function names(skills) {
      return skills.map((entry) => entry.name);
   }

   it('setSkills stores a registered socket\'s skills and notifies once, and ignores an unregistered one', () => {
      const { registry, router, listener } = setup();
      add(registry, 'a', 'agent');
      listener.mockClear();
      registry.setSkills('a', [skill('wiretap')]);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(names(router.skills())).toEqual(['wiretap']);
      listener.mockClear();
      registry.setSkills('ghost', [skill('other')]);
      expect(listener).not.toHaveBeenCalled();
      expect(registry.get('ghost')).toBeUndefined();
      expect(names(router.skills())).toEqual(['wiretap']);
   });

   it('registers an endpoint with no skills', () => {
      const { registry, router } = setup();
      add(registry, 'a', 'agent');
      expect(registry.get('a').skills).toEqual([]);
      expect(router.skills()).toEqual([]);
   });

   it('leaves out the plugin skills of a module the endpoint does not allow', () => {
      const { registry, router } = setup();
      add(registry, 'a', 'agent');
      registry.setGateState('a', {
         ...closedGateState(),
         allowedPluginModules: ['a'],
      });
      registry.setSkills('a', [
         skill('wiretap'),
         skill('a__g', 'a'),
         skill('b__g', 'b'),
      ]);
      expect(names(router.skills())).toEqual([
         'wiretap',
         'a__g',
      ]);
   });

   it('lists the skills of the endpoint a call would reach, agents first, and none without an endpoint', () => {
      const { registry, router } = setup();
      expect(router.skills()).toEqual([]);
      add(registry, 'h', 'human');
      add(registry, 'a', 'agent');
      registry.setSkills('h', [skill('human_skill')]);
      registry.setSkills('a', [skill('agent_skill')]);
      expect(names(router.skills())).toEqual(['agent_skill']);
      expect(names(router.skills({ endpoint: 'human' }))).toEqual(['human_skill']);
   });

   it('returns a copy, so the caller cannot change the registered skills', () => {
      const { registry, router } = setup();
      add(registry, 'a', 'agent');
      registry.setSkills('a', [skill('wiretap')]);
      router.skills().push(skill('extra'));
      expect(names(router.skills())).toEqual(['wiretap']);
   });

   it('marks an endpoint\'s skills pushed only once setSkills stores a list, an empty one included', () => {
      const { registry, router } = setup();
      add(registry, 'a', 'agent');
      expect(registry.get('a').skillsPushed).toBe(false);
      expect(router.snapshot().skillsPushed).toBe(false);
      registry.setSkills('a', []);
      expect(registry.get('a').skillsPushed).toBe(true);
      expect(router.snapshot().skillsPushed).toBe(true);
   });

   it('keeps the pushed mark when the same socket identifies again', () => {
      const { registry } = setup();
      add(registry, 'a', 'agent');
      registry.setSkills('a', [skill('wiretap')]);
      add(registry, 'a', 'human');
      expect(registry.get('a').skillsPushed).toBe(true);
   });

   it('keeps the skills when the same socket identifies again', () => {
      const { registry } = setup();
      add(registry, 'a', 'agent');
      registry.setSkills('a', [skill('wiretap')]);
      add(registry, 'a', 'human');
      expect(names(registry.get('a').skills)).toEqual(['wiretap']);
   });

   it('holds a risky plugin skill until the endpoint allows its exact version', () => {
      const { registry, router } = setup();
      add(registry, 'a', 'agent');
      registry.setGateState('a', {
         ...closedGateState(),
         allowedPluginModules: ['a'],
      });
      registry.setSkills('a', [
         skill('wiretap'),
         risky('a__r', 'a', 'a'.repeat(64)),
         skill('a__g', 'a'),
      ]);
      /**
       * Store skill decisions on the endpoint.
       * @param {object[]} skillDecisions - The sanitized decisions.
       * @returns {void}
       */
      const decide = (skillDecisions) => {
         registry.setSettings('a', {
            backupFolder: '',
            skillDecisions,
         });
      };
      decide([]);
      expect(names(router.skills())).toEqual([
         'wiretap',
         'a__g',
      ]);
      decide([
         {
            name: 'a__r',
            sha256: 'b'.repeat(64),
            decision: 'allow',
         },
      ]);
      expect(names(router.skills())).toEqual([
         'wiretap',
         'a__g',
      ]);
      decide([
         {
            name: 'a__r',
            sha256: 'a'.repeat(64),
            decision: 'block',
         },
      ]);
      expect(names(router.skills())).toEqual([
         'wiretap',
         'a__g',
      ]);
      decide([
         {
            name: 'a__r',
            sha256: 'a'.repeat(64),
            decision: 'allow',
         },
      ]);
      expect(names(router.skills())).toEqual([
         'wiretap',
         'a__r',
         'a__g',
      ]);
   });

   it('lists a shipped skill with a power and no decision', () => {
      const { registry, router } = setup();
      add(registry, 'a', 'agent');
      registry.setSkills('a', [risky('wiretap', undefined, 'c'.repeat(64))]);
      expect(names(router.skills())).toEqual(['wiretap']);
   });

   it('notifies when the skill decisions change and not for the Backup folder', () => {
      const { registry, listener } = setup();
      add(registry, 'a', 'agent');
      listener.mockClear();
      /** @type {object[]} A decision list. */
      const skillDecisions = [
         {
            name: 'a__r',
            sha256: 'a'.repeat(64),
            decision: 'allow',
         },
      ];
      registry.setSettings('a', {
         backupFolder: '',
         skillDecisions,
      });
      expect(listener).toHaveBeenCalledTimes(1);
      registry.setSettings('a', {
         backupFolder: '',
         skillDecisions: skillDecisions.map((entry) => ({ ...entry })),
      });
      registry.setSettings('a', {
         backupFolder: 'D:/elsewhere',
         skillDecisions,
      });
      expect(listener).toHaveBeenCalledTimes(1);
   });
});

describe('router invokeTool', () => {
   /**
    * Build the registry tool a client would register.
    * @param {string} name - Name the tool registers under.
    * @param {object} [overrides] - Registry entry fields replacing the defaults.
    * @returns {object} The sanitized tool.
    */
   function tool(name, overrides = {}) {
      const outcome = sanitizeRegistry(
         registryPayload([
            script(name, {
               inputSchema: { type: 'object' },
               ...overrides,
            }),
         ]),
         () => undefined,
      );
      return outcome.tools[0];
   }

   /**
    * Build a router over endpoints that registered tools.
    * @param {Array<[string, string, object[]]>} endpoints - Socket id, kind and registered tools of each endpoint.
    * @returns {{ router: ReturnType<typeof createRouter>, registry: ReturnType<typeof createEndpointRegistry>,
    * sent: object[] }} The router, its registry and the payloads it sent.
    */
   function setup(endpoints) {
      const registry = createEndpointRegistry();
      endpoints.forEach(([id, kind, tools]) => {
         add(registry, id, kind);
         registry.setTools(id, tools);
      });
      const sent = [];
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async (socketId, payload) => {
            sent.push({
               socketId,
               payload,
            });
            return {
               ok: true,
               result: 'ran',
            };
         },
         ping: async () => undefined,
         log: () => undefined,
         newRequestId: () => 'req-1',
      });
      return {
         router,
         registry,
         sent,
      };
   }

   it('runs the tool on the picked endpoint and returns that endpoint\'s declaration with the result', async () => {
      const listed = tool('echo');
      const picked = tool('echo', { result: { budgetBytes: 50 } });
      const { router, sent } = setup([['a', 'agent', [picked]]]);
      const outcome = await router.invokeTool('echo', { text: 'hi' }, { listed });
      expect(outcome.result).toBe('ran');
      expect(outcome.tool).toBe(picked);
      expect(sent).toEqual([
         {
            socketId: 'a',
            payload: {
               op: OP_CALL_TOOL,
               params: {
                  name: 'echo',
                  arguments: { text: 'hi' },
               },
               requestId: 'req-1',
            },
         },
      ]);
   });

   it('fails with TOOL_GONE, sending nothing, when the picked endpoint does not register the name', async () => {
      const { router, sent } = setup([['a', 'agent', [tool('other')]]]);
      await expect(router.invokeTool('echo', {}, { listed: tool('echo') })).rejects.toMatchObject({
         name: 'BridgeError',
         code: TOOL_GONE,
      });
      expect(sent).toEqual([]);
   });

   it('denies, sending nothing, when the picked endpoint declares a different gate than the listed tool', async () => {
      const listed = tool('writer', { gate: 'allowUserWrites' });
      const { router, registry, sent } = setup([['a', 'agent', [tool('writer')]]]);
      registry.setGateState('a', {
         ...closedGateState(),
         allowUserWrites: true,
      });
      await expect(router.invokeTool('writer', {}, { listed })).rejects.toMatchObject({ code: GATE_DENIED });
      expect(sent).toEqual([]);
   });

   it('denies when the picked endpoint declares a gate the listed tool did not', async () => {
      const listed = tool('writer');
      const { router, sent } = setup([['a', 'agent', [tool('writer', { gate: 'allowUserWrites' })]]]);
      await expect(router.invokeTool('writer', {}, { listed })).rejects.toMatchObject({ code: GATE_DENIED });
      expect(sent).toEqual([]);
   });

   it('judges the shared gate on the snapshot of the picked endpoint only', async () => {
      const gated = tool('writer', { gate: 'allowUserWrites' });
      const { router, registry, sent } = setup([
         ['h', 'human', [gated]],
         ['a', 'agent', [gated]],
      ]);
      registry.setGateState('h', {
         ...closedGateState(),
         allowUserWrites: true,
      });
      await expect(router.invokeTool('writer', {}, { listed: gated })).rejects.toMatchObject({ code: GATE_DENIED });
      registry.setGateState('a', {
         ...closedGateState(),
         allowUserWrites: true,
      });
      await router.invokeTool('writer', {}, { listed: gated });
      expect(sent.map((entry) => entry.socketId)).toEqual(['a']);
   });

   it('restricts the pick to the endpoint kind and does not fall back', async () => {
      const listed = tool('echo');
      const { router, sent } = setup([['a', 'agent', [listed]]]);
      await expect(router.invokeTool('echo', {}, {
         endpoint: 'human',
         listed,
      })).rejects.toMatchObject({ code: NO_ENDPOINT });
      expect(sent).toEqual([]);
   });

   it('refuses the call, sending nothing, when the picked endpoint declares other arguments for the name', async () => {
      const listed = tool('echo');
      const other = tool('echo', {
         inputSchema: {
            type: 'object',
            properties: { count: { type: 'integer' } },
         },
      });
      const { router, sent } = setup([['a', 'agent', [other]]]);
      await expect(router.invokeTool('echo', {}, { listed })).rejects.toMatchObject({ code: TOOL_GONE });
      expect(sent).toEqual([]);
   });

   it('runs the call when only the description or the result budget differs', async () => {
      const listed = tool('echo');
      const picked = tool('echo', {
         description: 'Another description.',
         result: { budgetBytes: 50 },
      });
      const { router, sent } = setup([['a', 'agent', [picked]]]);
      await router.invokeTool('echo', {}, { listed });
      expect(sent).toHaveLength(1);
   });

   it('routes a dom script to the agent endpoint, not to the first healthy endpoint of the route order', async () => {
      const listed = tool('shot', { requires: 'dom' });
      const { router, sent } = setup([
         ['h', 'human', [listed]],
         ['a', 'agent', [listed]],
      ]);
      await router.invokeTool('shot', {}, { listed });
      expect(sent.map((entry) => entry.socketId)).toEqual(['a']);
   });

   it('falls back to a DOM-capable human tab for a dom script when no agent endpoint is connected', async () => {
      const listed = tool('shot', { requires: 'dom' });
      const { router, sent } = setup([['h', 'human', [listed]]]);
      await router.invokeTool('shot', {}, { listed });
      expect(sent.map((entry) => entry.socketId)).toEqual(['h']);
   });

   it('still falls back from the agent to a human tab for an api script', async () => {
      const listed = tool('reader', { requires: 'api' });
      const { router, sent } = setup([['h', 'human', [listed]]]);
      await router.invokeTool('reader', {}, { listed });
      expect(sent.map((entry) => entry.socketId)).toEqual(['h']);
   });

   it('names both kinds when no DOM-capable endpoint is connected', async () => {
      const listed = tool('shot', { requires: 'dom' });
      const { router, registry, sent } = setup([]);
      add(registry, 'h', 'human', false);
      registry.setTools('h', [listed]);
      add(registry, 'a', 'agent', false);
      registry.setTools('a', [listed]);
      const error = await router.invokeTool('shot', {}, { listed }).catch((cause) => cause);
      expect(error).toMatchObject({
         code: NO_ENDPOINT,
         message: NO_DOM_ENDPOINT,
      });
      expect(Buffer.byteLength(error.message)).toBeLessThanOrEqual(256);
      expect(sent).toEqual([]);
      const named = await router.invokeTool('shot', {}, {
         endpoint: 'agent',
         listed,
      }).catch((cause) => cause);
      expect(named.message).toContain("'agent'");
   });

   it('resolves the kind of the endpoint that ran the tool', async () => {
      const listed = tool('echo');
      const { router } = setup([['h', 'human', [listed]]]);
      expect((await router.invokeTool('echo', {}, { listed })).kind).toBe('human');
   });

   it('refuses a dom script when the only agent endpoint cannot run DOM scripts', async () => {
      const listed = tool('shot', { requires: 'dom' });
      const { router, registry, sent } = setup([]);
      add(registry, 'a', 'agent', false);
      registry.setTools('a', [listed]);
      await expect(router.invokeTool('shot', {}, { listed })).rejects.toMatchObject({ code: NO_ENDPOINT });
      expect(sent).toEqual([]);
   });

   it('skips an agent endpoint without DOM and uses a later one that has it', async () => {
      const listed = tool('shot', { requires: 'dom' });
      const { router, registry, sent } = setup([]);
      add(registry, 'a1', 'agent', false);
      registry.setTools('a1', [listed]);
      add(registry, 'a2', 'agent', true);
      registry.setTools('a2', [listed]);
      await router.invokeTool('shot', {}, { listed });
      expect(sent.map((entry) => entry.socketId)).toEqual(['a2']);
   });

   it('routes a dom script to a human tab only when the session restricts the kind to human', async () => {
      const listed = tool('shot', { requires: 'dom' });
      const { router, sent } = setup([
         ['h', 'human', [listed]],
         ['a', 'agent', [listed]],
      ]);
      await router.invokeTool('shot', {}, {
         endpoint: 'human',
         listed,
      });
      expect(sent.map((entry) => entry.socketId)).toEqual(['h']);
   });

   it('refuses a dom script on a restricted human kind whose tabs cannot run DOM scripts', async () => {
      const listed = tool('shot', { requires: 'dom' });
      const { router, registry, sent } = setup([]);
      add(registry, 'h', 'human', false);
      registry.setTools('h', [listed]);
      const error = await router.invokeTool('shot', {}, {
         endpoint: 'human',
         listed,
      }).catch((cause) => cause);
      expect(error.code).toBe(NO_ENDPOINT);
      expect(error.message).toContain("'human'");
      expect(sent).toEqual([]);
   });

   it('reports ENDPOINT_UNAVAILABLE for a dom script whose only DOM agent is unresponsive', async () => {
      const listed = tool('shot', { requires: 'dom' });
      const { router, registry, sent } = setup([['a', 'agent', [listed]]]);
      registry.setHealth('a', 'unresponsive');
      await expect(router.invokeTool('shot', {}, { listed })).rejects.toMatchObject({ code: ENDPOINT_UNAVAILABLE });
      expect(sent).toEqual([]);
   });

   it('reports NO_ENDPOINT, not unavailable, when the unresponsive agent has no DOM anyway', async () => {
      const listed = tool('shot', { requires: 'dom' });
      const { router, registry } = setup([]);
      add(registry, 'a', 'agent', false);
      registry.setTools('a', [listed]);
      registry.setHealth('a', 'unresponsive');
      await expect(router.invokeTool('shot', {}, { listed })).rejects.toMatchObject({ code: NO_ENDPOINT });
   });

   it('refuses the call when the picked endpoint declares another requires for the name', async () => {
      const listed = tool('shot', { requires: 'api' });
      const { router, sent } = setup([['a', 'agent', [tool('shot', { requires: 'dom' })]]]);
      await expect(router.invokeTool('shot', {}, { listed })).rejects.toMatchObject({ code: TOOL_GONE });
      expect(sent).toEqual([]);
   });

   it('refuses the call when the picked endpoint declares another mutates for the name', async () => {
      const listed = tool('shot', { mutates: false });
      const { router, sent } = setup([['a', 'agent', [tool('shot', { mutates: true })]]]);
      await expect(router.invokeTool('shot', {}, { listed })).rejects.toMatchObject({ code: TOOL_GONE });
      expect(sent).toEqual([]);
   });

   describe('plugin tools', () => {
      /**
       * Build the plugin tool of module `my-mod` that declares the `allowUserWrites` gate.
       * @returns {object} The sanitized tool.
       */
      function plugin() {
         return tool('my-mod__echo', {
            moduleId: 'my-mod',
            gate: 'allowUserWrites',
         });
      }

      it('denies a plugin tool whose module the picked endpoint does not allow, sending nothing', async () => {
         const listed = plugin();
         const { router, registry, sent } = setup([['a', 'agent', [listed]]]);
         registry.setGateState('a', {
            ...closedGateState(),
            allowUserWrites: true,
         });
         const error = await router.invokeTool('my-mod__echo', {}, { listed }).catch((cause) => cause);
         expect(error.code).toBe(GATE_DENIED);
         expect(error.message).toContain('allowedPluginModules');
         expect(sent).toEqual([]);
      });

      it('denies a plugin tool whose declared gate is closed while its module is allowed', async () => {
         const listed = plugin();
         const { router, registry, sent } = setup([['a', 'agent', [listed]]]);
         registry.setGateState('a', {
            ...closedGateState(),
            allowedPluginModules: ['my-mod'],
         });
         const error = await router.invokeTool('my-mod__echo', {}, { listed }).catch((cause) => cause);
         expect(error.code).toBe(GATE_DENIED);
         expect(error.message).toContain('allowUserWrites');
         expect(sent).toEqual([]);
      });

      it('judges the module gate before the declared gate when both are closed, sending nothing', async () => {
         const listed = plugin();
         const { router, registry, sent } = setup([['a', 'agent', [listed]]]);
         registry.setGateState('a', closedGateState());
         const error = await router.invokeTool('my-mod__echo', {}, { listed }).catch((cause) => cause);
         expect(error.code).toBe(GATE_DENIED);
         expect(error.message).toContain('allowedPluginModules');
         expect(error.message).not.toContain('allowUserWrites');
         expect(sent).toEqual([]);
      });

      it('runs a plugin tool when its module and its declared gate are both open', async () => {
         const listed = plugin();
         const { router, registry, sent } = setup([['a', 'agent', [listed]]]);
         registry.setGateState('a', {
            ...closedGateState(),
            allowUserWrites: true,
            allowedPluginModules: ['my-mod'],
         });
         const outcome = await router.invokeTool('my-mod__echo', {}, { listed });
         expect(outcome.result).toBe('ran');
         expect(sent).toHaveLength(1);
      });

      it('denies when the picked endpoint\'s gates differ from the listed tool\'s', async () => {
         const listed = tool('my-mod__echo', { moduleId: 'my-mod' });
         const { router, registry, sent } = setup([['a', 'agent', [plugin()]]]);
         registry.setGateState('a', {
            ...closedGateState(),
            allowUserWrites: true,
            allowedPluginModules: ['my-mod'],
         });
         await expect(router.invokeTool('my-mod__echo', {}, { listed })).rejects.toMatchObject({ code: GATE_DENIED });
         expect(sent).toEqual([]);
      });

      it('lists a plugin tool only while the routed endpoint\'s snapshot allows its module', () => {
         const { router, registry } = setup([['a', 'agent', [
            tool('shipped_one'),
            plugin(),
         ]]]);
         expect(router.tools().map((entry) => entry.name)).toEqual(['shipped_one']);
         registry.setGateState('a', {
            ...closedGateState(),
            allowedPluginModules: ['my-mod'],
         });
         expect(router.tools().map((entry) => entry.name)).toEqual([
            'shipped_one',
            'my-mod__echo',
         ]);
      });

      it('lists 3,000 plugin tools against a 30,000-id module list, keeping only the allowed modules\' tools', () => {
         /** @type {object} One sanitized plugin tool, copied for each module. */
         const base = plugin();
         /** @type {object[]} One plugin tool for each of the modules m0 to m2999. */
         const plugins = Array.from({ length: 3000 }, (_, index) => ({
            ...base,
            name: `m${index}__echo`,
            gates: [
               {
                  gate: 'allowedPluginModules',
                  moduleId: `m${index}`,
               },
               { gate: 'allowUserWrites' },
            ],
         }));
         const { router, registry } = setup([['a', 'agent', [
            tool('shipped_one'),
            ...plugins,
         ]]]);
         registry.setGateState('a', {
            ...closedGateState(),
            // The even-numbered modules m0 to m59998: half of the tools' modules and 28,500 others.
            allowedPluginModules: Array.from({ length: 30000 }, (_, index) => `m${index * 2}`),
         });
         expect(router.tools().map((entry) => entry.name)).toEqual([
            'shipped_one',
            ...Array.from({ length: 1500 }, (_, index) => `m${index * 2}__echo`),
         ]);
      });
   });
});

describe('router reply wait', () => {
   /**
    * Build the registry tool a client would register with the given argument schema.
    * @param {string} name - Name the tool registers under.
    * @param {object} inputSchema - The tool's JSON Schema for its arguments.
    * @returns {object} The sanitized tool.
    */
   function tool(name, inputSchema) {
      return sanitizeRegistry(registryPayload([script(name, { inputSchema })]), () => undefined).tools[0];
   }

   // An argument schema that declares the shared `timeoutMs` argument.
   const timedSchema = {
      type: 'object',
      properties: {
         timeoutMs: {
            type: 'integer',
            minimum: 1000,
            maximum: 300000,
         },
      },
   };

   // An argument schema without `timeoutMs`.
   const plainSchema = {
      type: 'object',
      properties: { text: { type: 'string' } },
   };

   /**
    * Build a router over one agent endpoint whose transport records each reply wait and answers or times out.
    * @param {object[]} tools - The tools the endpoint registers.
    * @param {boolean} [silent] - Whether the transport rejects with a timeout instead of acking.
    * @returns {{ router: ReturnType<typeof createRouter>, waits: number[] }} The router and the waits it sent with.
    */
   function setup(tools, silent = false) {
      const registry = createEndpointRegistry();
      add(registry, 'a', 'agent');
      registry.setTools('a', tools);
      /** @type {number[]} The reply wait of each send, in milliseconds. */
      const waits = [];
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async (_socketId, _payload, timeoutMs) => {
            waits.push(timeoutMs);
            if (silent) {
               throw new EndpointTimeoutError('operation has timed out');
            }
            return { ok: true };
         },
         ping: async () => undefined,
         log: () => undefined,
      });
      return {
         router,
         waits,
      };
   }

   it('waits timeoutMs + 2000 ms for a tool whose schema declares timeoutMs', async () => {
      const listed = tool('slow', timedSchema);
      const { router, waits } = setup([listed]);
      await router.invokeTool('slow', { timeoutMs: 300000 }, { listed });
      await router.invokeTool('slow', { timeoutMs: 1000 }, { listed });
      expect(waits).toEqual([
         302000,
         3000,
      ]);
   });

   it('waits 10000 ms for a declaring tool called without timeoutMs', async () => {
      const listed = tool('slow', timedSchema);
      const { router, waits } = setup([listed]);
      await router.invokeTool('slow', {}, { listed });
      expect(waits).toEqual([10000]);
   });

   it('waits 10000 ms when the tool does not declare timeoutMs, whatever the arguments carry', async () => {
      const listed = tool('echo', plainSchema);
      const { router, waits } = setup([listed]);
      await router.invokeTool('echo', { timeoutMs: 60000 }, { listed });
      expect(waits).toEqual([10000]);
   });

   it('waits 10000 ms for a plain operation', async () => {
      const { router, waits } = setup([]);
      await router.invoke(OP_CALL_TOOL, { arguments: { timeoutMs: 60000 } });
      expect(waits).toEqual([10000]);
   });

   it('names the call\'s own wait in the ENDPOINT_TIMEOUT message', async () => {
      const listed = tool('slow', timedSchema);
      const { router } = setup([listed], true);
      const timed = await router.invokeTool('slow', { timeoutMs: 30000 }, { listed }).catch((cause) => cause);
      expect(timed).toMatchObject({
         code: ENDPOINT_TIMEOUT,
         message: 'Foundry did not respond in 32 s; the operation may still have applied. Check before retrying.',
      });
      const plain = await router.invokeTool('slow', {}, { listed }).catch((cause) => cause);
      expect(plain.message).toBe(
         'Foundry did not respond in 10 s; the operation may still have applied. Check before retrying.',
      );
   });
});

describe('createEndpointRegistry settings', () => {
   it('stores sanitized settings from identify, and defaults when absent or invalid', () => {
      const registry = createEndpointRegistry();
      registry.register(
         's1',
         validateIdentify(identify({ settings: { backupFolder: 'C:/backups', extra: 1 } })).identity,
      );
      expect(registry.get('s1').settings).toEqual({
         backupFolder: 'C:/backups',
         skillDecisions: [],
      });
      add(registry, 's2', 'human');
      expect(registry.get('s2').settings).toEqual(defaultBridgeSettings());
      for (const settings of ['C:/backups', 5, null, { backupFolder: 7 }, { backupFolder: 'a\u0000b' }]) {
         const result = validateIdentify(identify({ settings }));
         expect(result.ok).toBe(true);
         expect(result.identity.settings).toEqual(defaultBridgeSettings());
      }
   });

   it('setSettings replaces a registered endpoint\'s settings and ignores an unregistered socket', () => {
      const registry = createEndpointRegistry();
      add(registry, 's1', 'human');
      /** @type {number} Change notifications received. */
      let notified = 0;
      registry.subscribe(() => {
         notified++;
      });
      registry.setSettings('s1', {
         backupFolder: 'D:/elsewhere',
         skillDecisions: [],
      });
      expect(registry.get('s1').settings).toEqual({
         backupFolder: 'D:/elsewhere',
         skillDecisions: [],
      });
      registry.setSettings('ghost', {
         backupFolder: 'D:/elsewhere',
         skillDecisions: [],
      });
      expect(registry.get('ghost')).toBeUndefined();
      expect(registry.list()).toHaveLength(1);
      expect(notified).toBe(0);
   });
});

describe('router invoke hooks', () => {
   /**
    * Build a router over one human endpoint whose transport records every send and answers with `respond`.
    * @param {(payload: object) => Promise<unknown>} [respond] - The transport's answer to a send.
    * @param {string[]} [order] - A log the transport appends `'send'` to.
    * @returns {{ router: ReturnType<typeof createRouter>, registry: object, sent: object[] }} The router and its parts.
    */
   function setup(respond = async () => ({ ok: true, result: 'done' }), order = []) {
      const registry = createEndpointRegistry();
      add(registry, 'h', 'human');
      /** @type {object[]} The `{ socketId, payload, timeoutMs }` of each send. */
      const sent = [];
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: (socketId, payload, timeoutMs) => {
            order.push('send');
            sent.push({
               socketId,
               payload,
               timeoutMs,
            });
            return respond(payload);
         },
         ping: async () => undefined,
         log: () => undefined,
         newRequestId: () => 'req-9',
      });
      return {
         router,
         registry,
         sent,
      };
   }

   it('prepare sees the picked endpoint and the requestId, and its object replaces params', async () => {
      const { router, sent } = setup();
      /** @type {object[]} The `[endpoint, requestId]` pairs prepare saw. */
      const seen = [];
      const prepared = { replaced: true };
      await expect(
         router.invoke(
            'op',
            { original: true },
            {
               prepare: (endpoint, requestId) => {
                  seen.push([endpoint.socketId, requestId]);
                  return prepared;
               },
            },
         ),
      ).resolves.toBe('done');
      expect(seen).toEqual([['h', 'req-9']]);
      expect(sent).toHaveLength(1);
      expect(sent[0].payload.params).toBe(prepared);
      expect(sent[0].payload.requestId).toBe('req-9');
   });

   it('keeps params when prepare returns undefined', async () => {
      const { router, sent } = setup();
      const params = { original: true };
      await router.invoke('op', params, { prepare: () => undefined });
      expect(sent[0].payload.params).toBe(params);
   });

   it('a prepare that throws sends nothing and rejects with its error', async () => {
      const { router, sent } = setup();
      const failure = new BridgeError('BACKUP_BUSY', 'busy');
      await expect(
         router.invoke(
            'op',
            {},
            {
               prepare: () => {
                  throw failure;
               },
            },
         ),
      ).rejects.toBe(failure);
      expect(sent).toEqual([]);
   });

   it('runs prepare after the requireGate check, so a closed gate never reaches prepare', async () => {
      const { router, sent } = setup();
      /** @type {number} Calls of prepare. */
      let prepared = 0;
      await expect(
         router.invoke(
            'op',
            {},
            {
               requireGate: { gate: 'allowUserWrites' },
               prepare: () => {
                  prepared++;
                  return {};
               },
            },
         ),
      ).rejects.toMatchObject({ code: GATE_DENIED });
      expect(prepared).toBe(0);
      expect(sent).toEqual([]);
   });

   it('calls onSent after send was called and before the ack resolves', async () => {
      /** @type {string[]} The order of the transport, the hook and the ack. */
      const order = [];
      const { router } = setup(async () => {
         await Promise.resolve();
         order.push('ack');
         return { ok: true };
      }, order);
      await router.invoke(
         'op',
         {},
         {
            onSent: () => {
               order.push('onSent');
            },
         },
      );
      expect(order).toEqual([
         'send',
         'onSent',
         'ack',
      ]);
   });

   it('waits replyWaitMs for the reply and names it in the timeout message', async () => {
      vi.useFakeTimers();
      try {
         const registry = createEndpointRegistry();
         add(registry, 'h', 'human');
         /** @type {number[]} The reply wait of each send, in milliseconds. */
         const waits = [];
         const silent = createRouter(registry, {
            cancel: () => undefined,
            send: (_socketId, _payload, timeoutMs) => {
               waits.push(timeoutMs);
               return new Promise((_resolve, reject) => {
                  setTimeout(() => reject(new EndpointTimeoutError('operation has timed out')), timeoutMs);
               });
            },
            ping: async () => undefined,
            log: () => undefined,
         });
         /** @type {unknown} The settled outcome of the call, once it settles. */
         let outcome;
         silent.invoke('op', {}, { replyWaitMs: 3000 }).catch((cause) => {
            outcome = cause;
         });
         await vi.advanceTimersByTimeAsync(2999);
         expect(outcome).toBeUndefined();
         await vi.advanceTimersByTimeAsync(1);
         expect(waits).toEqual([3000]);
         expect(outcome).toMatchObject({
            code: ENDPOINT_TIMEOUT,
            message: 'Foundry did not respond in 3 s; the operation may still have applied. Check before retrying.',
         });
      } finally {
         vi.useRealTimers();
      }
   });

   it('snapshot copies the gate state and settings of the endpoint invoke would pick, or undefined', () => {
      const { router, registry } = setup();
      add(registry, 'a', 'agent');
      registry.setGateState('a', {
         ...closedGateState(),
         allowUserWrites: true,
      });
      registry.setSettings('a', { backupFolder: 'C:/agent' });
      const snapshot = router.snapshot();
      expect(snapshot).toEqual({
         socketId: 'a',
         gateState: {
            ...closedGateState(),
            allowUserWrites: true,
         },
         settings: { backupFolder: 'C:/agent' },
         skillsPushed: false,
      });
      snapshot.settings.backupFolder = 'changed';
      snapshot.gateState.allowUserWrites = false;
      expect(registry.get('a').settings.backupFolder).toBe('C:/agent');
      expect(registry.get('a').gateState.allowUserWrites).toBe(true);
      expect(router.snapshot({ endpoint: 'human' })).toEqual({
         socketId: 'h',
         gateState: closedGateState(),
         settings: defaultBridgeSettings(),
         skillsPushed: false,
      });
      registry.setHealth('a', 'unresponsive');
      registry.remove('h');
      expect(router.snapshot()).toBeUndefined();
   });

   it('reports a client that claims a sidecar backup code as OP_FAILED', async () => {
      const { router } = setup(async () => ({
         ok: false,
         error: {
            code: TRASH_FAILED,
            message: 'claimed',
         },
      }));
      await expect(router.invoke('op', {})).rejects.toMatchObject({
         code: OP_FAILED,
         message: 'claimed',
      });
   });
});

describe('router dom option', () => {
   /**
    * Build a router over a human endpoint that can run DOM scripts and an agent endpoint that cannot.
    * @returns {{ router: ReturnType<typeof createRouter>, registry: ReturnType<typeof createEndpointRegistry>,
    * sent: string[] }} The router, its registry and the socket ids it sent to.
    */
   function setup() {
      const registry = createEndpointRegistry();
      add(registry, 'h1', 'human', true);
      add(registry, 'a1', 'agent', false);
      /** @type {string[]} The socket id of every send. */
      const sent = [];
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async (socketId) => {
            sent.push(socketId);
            return {
               ok: true,
               result: 'done',
            };
         },
         ping: async () => undefined,
         log: () => undefined,
         newRequestId: () => 'req-1',
      });
      return {
         router,
         registry,
         sent,
      };
   }

   it('gives the snapshot of a DOM-capable endpoint, of the agent kind first, when dom is set', () => {
      const { router, registry } = setup();
      expect(router.snapshot().socketId).toBe('a1');
      expect(router.snapshot({ dom: true }).socketId).toBe('h1');
      add(registry, 'a2', 'agent', true);
      expect(router.snapshot({ dom: true }).socketId).toBe('a2');
      expect(router.snapshot({
         endpoint: 'human',
         dom: true,
      }).socketId).toBe('h1');
   });

   it('routes a plain invoke with dom set to a DOM-capable agent endpoint first, '
      + 'else to a DOM-capable human one', async () => {
      const { router, registry, sent } = setup();
      await expect(router.invoke('runAgentScript', {}, { dom: true })).resolves.toBe('done');
      registry.remove('h1');
      await expect(router.invoke('runAgentScript', {}, { dom: true })).rejects.toMatchObject({
         code: NO_ENDPOINT,
         message: NO_DOM_ENDPOINT,
      });
      add(registry, 'h2', 'human', true);
      add(registry, 'a2', 'agent', true);
      await expect(router.invoke('runAgentScript', {}, { dom: true })).resolves.toBe('done');
      await expect(router.invoke('runAgentScript', {})).resolves.toBe('done');
      expect(sent).toEqual([
         'h1',
         'a2',
         'a1',
      ]);
   });
});

describe('router connection key and cancel', () => {
   /**
    * Build a router over one human endpoint whose transport records every send, holds the ack until the test answers
    * it, and records every cancel.
    * @returns {{ router: ReturnType<typeof createRouter>, sent: object[], cancels: object[], answer: Function }} The
    * router, its sends, its cancels and a function that answers the held send.
    */
   function setup() {
      const registry = createEndpointRegistry();
      add(registry, 'h', 'human');
      /** @type {object[]} The payload of each send. */
      const sent = [];
      /** @type {object[]} The `{ socketId, requestId }` of each cancel. */
      const cancels = [];
      /**
       * Answers the latest held send with the ack it is given.
       * @type {Function}
       */
      let answer = () => undefined;
      const router = createRouter(registry, {
         send: (_socketId, payload) => {
            sent.push(payload);
            return new Promise((resolve) => {
               answer = resolve;
            });
         },
         cancel: (socketId, requestId) => {
            cancels.push({
               socketId,
               requestId,
            });
         },
         ping: async () => undefined,
         log: () => undefined,
         newRequestId: () => 'req-7',
      });
      return {
         router,
         sent,
         cancels,
         answer: (ack) => answer(ack),
      };
   }

   it('sends the connection key with the invoke, and none when the call has none', async () => {
      const { router, sent, answer } = setup();
      const withKey = router.invoke('op', {}, { connection: 'abcdefghijklmnopqrstuv' });
      answer({ ok: true, result: 1 });
      await withKey;
      const without = router.invoke('op', {});
      answer({ ok: true, result: 2 });
      await without;
      expect(sent[0].connection).toBe('abcdefghijklmnopqrstuv');
      expect('connection' in sent[1]).toBe(false);
   });

   it('sends the connection key of a registry tool call', async () => {
      const listed = sanitizeRegistry(
         registryPayload([script('echo', { inputSchema: { type: 'object' } })]),
         () => undefined,
      ).tools[0];
      const registry = createEndpointRegistry();
      add(registry, 'h', 'human');
      registry.setTools('h', [listed]);
      /** @type {object[]} The payload of each send. */
      const sent = [];
      const router = createRouter(registry, {
         send: async (_socketId, payload) => {
            sent.push(payload);
            return {
               ok: true,
               result: 'ran',
            };
         },
         cancel: () => undefined,
         ping: async () => undefined,
         log: () => undefined,
         newRequestId: () => 'req-8',
      });
      await router.invokeTool('echo', {}, {
         listed,
         connection: 'abcdefghijklmnopqrstuv',
      });
      expect(sent[0].connection).toBe('abcdefghijklmnopqrstuv');
   });

   it('emits bridge:cancel once when the MCP request is cancelled before the ack', async () => {
      const { router, cancels, answer } = setup();
      const controller = new AbortController();
      const pending = router.invoke('op', {}, { signal: controller.signal }).catch((error) => error);
      controller.abort();
      controller.abort();
      expect(cancels).toEqual([{ socketId: 'h', requestId: 'req-7' }]);
      answer({ ok: true, result: 'late' });
      await pending;
      controller.abort();
      expect(cancels).toHaveLength(1);
   });

   it('sends nothing, prepares nothing and emits no cancel when the signal is already aborted', async () => {
      const { router, sent, cancels } = setup();
      /** @type {string[]} The requestIds `prepare` was called with. */
      const prepared = [];
      const error = await router
         .invoke('op', {}, {
            signal: AbortSignal.abort(),
            prepare: (_endpoint, requestId) => {
               prepared.push(requestId);
               return {};
            },
         })
         .catch((cause) => cause);
      expect(error).toBeInstanceOf(BridgeError);
      expect(error.code).toBe('OP_FAILED');
      expect(error.message).toContain('cancelled');
      expect(sent).toEqual([]);
      expect(prepared).toEqual([]);
      expect(cancels).toEqual([]);
   });

   it('emits bridge:cancel once when the reply wait runs out', async () => {
      const registry = createEndpointRegistry();
      add(registry, 'h', 'human');
      /** @type {object[]} The `{ socketId, requestId }` of each cancel. */
      const cancels = [];
      const router = createRouter(registry, {
         send: async () => {
            throw new EndpointTimeoutError('operation has timed out');
         },
         cancel: (socketId, requestId) => {
            cancels.push({
               socketId,
               requestId,
            });
         },
         ping: async () => undefined,
         log: () => undefined,
         newRequestId: () => 'req-9',
      });
      const error = await router.invoke('op', {}).catch((cause) => cause);
      expect(error.code).toBe('ENDPOINT_TIMEOUT');
      expect(cancels).toEqual([{ socketId: 'h', requestId: 'req-9' }]);
   });

   it('emits no cancel when the call settles before the signal aborts', async () => {
      const { router, cancels, answer } = setup();
      const controller = new AbortController();
      const pending = router.invoke('op', {}, { signal: controller.signal });
      answer({ ok: true, result: 'done' });
      await pending;
      controller.abort();
      expect(cancels).toEqual([]);
   });
});

describe('router images of an ack', () => {
   /**
    * Build a router over one human endpoint that answers every send with the given ack.
    * @param {object} ack - What the endpoint's client sends back for every call.
    * @returns {ReturnType<typeof createRouter>} A router wired to a fake transport and a registry of that endpoint.
    */
   function routerAnswering(ack) {
      const registry = createEndpointRegistry();
      add(registry, 'h', 'human');
      return createRouter(registry, {
         cancel: () => undefined,
         send: async () => ack,
         ping: async () => undefined,
         log: () => undefined,
         newRequestId: () => 'req-9',
      });
   }

   it('keeps the acked images and the kind that ran the call with invokeWithImages, no images when none', async () => {
      /** @type {{ data: string, mimeType: string }[]} The images of the ack. */
      const images = [
         {
            data: 'AAAA',
            mimeType: 'image/png',
         },
      ];
      expect(await routerAnswering({
         ok: true,
         result: 'r',
         images,
      }).invokeWithImages('op', {})).toEqual({
         result: 'r',
         images,
         kind: 'human',
      });
      expect(await routerAnswering({
         ok: true,
         result: 'r',
      }).invokeWithImages('op', {})).toEqual({
         result: 'r',
         images: [],
         kind: 'human',
      });
   });

   it('refuses a malformed images ack as OP_FAILED on every route', async () => {
      /** @type {object} The ack with an images field that is not an array. */
      const ack = {
         ok: true,
         result: 'r',
         images: 'x',
      };
      await expect(routerAnswering(ack).invokeWithImages('op', {})).rejects.toMatchObject({
         code: 'OP_FAILED',
         message: 'The client acked malformed images.',
      });
      await expect(routerAnswering(ack).invoke('op', {})).rejects.toMatchObject({ code: 'OP_FAILED' });
   });

   it('returns the images of a registry tool call with its result', async () => {
      const listed = sanitizeRegistry(
         registryPayload([script('echo', { inputSchema: { type: 'object' } })]),
         () => undefined,
      ).tools[0];
      const registry = createEndpointRegistry();
      add(registry, 'h', 'human');
      registry.setTools('h', [listed]);
      const router = createRouter(registry, {
         cancel: () => undefined,
         send: async () => ({
            ok: true,
            result: 'ran',
            images: [
               {
                  data: 'AAAA',
                  mimeType: 'image/png',
               },
            ],
         }),
         ping: async () => undefined,
         log: () => undefined,
         newRequestId: () => 'req-9',
      });
      const outcome = await router.invokeTool('echo', {}, { listed });
      expect(outcome.images).toEqual([
         {
            data: 'AAAA',
            mimeType: 'image/png',
         },
      ]);
   });
});

describe('pending approvals', () => {
   // A connection key of the shape the sidecar makes.
   const KEY = 'abcdefghijklmnopqrstuv';

   /**
    * Build a router over one agent endpoint whose transport holds each send until the test settles it, and records
    * every cancel.
    * @returns {{ router: ReturnType<typeof createRouter>, cancels: object[], settle: Function, fail: Function,
    * listed: object }} The router, its cancels, functions that answer or reject the held send, and a listed tool.
    */
   function setup() {
      const listed = sanitizeRegistry(
         registryPayload([script('echo', { inputSchema: { type: 'object' } })]),
         () => undefined,
      ).tools[0];
      const registry = createEndpointRegistry();
      add(registry, 'a', 'agent');
      registry.setTools('a', [listed]);
      /** @type {object[]} The `{ socketId, requestId }` of each cancel. */
      const cancels = [];
      /** @type {{ resolve: Function, reject: Function }} The settlers of the latest held send. */
      let held = {
         resolve: () => undefined,
         reject: () => undefined,
      };
      const router = createRouter(registry, {
         send: () => new Promise((resolve, reject) => {
            held = {
               resolve,
               reject,
            };
         }),
         cancel: (socketId, requestId) => {
            cancels.push({
               socketId,
               requestId,
            });
         },
         ping: async () => undefined,
         log: () => undefined,
         newRequestId: () => 'req-a',
      });
      return {
         router,
         cancels,
         settle: (ack) => held.resolve(ack),
         fail: (error) => held.reject(error),
         listed,
      };
   }

   /**
    * Build a stub ask that answers `once`.
    * @returns {Function} A mock ask that resolves to an approval of this request.
    */
   function stubAsk() {
      return vi.fn(async () => ({ answer: 'once' }));
   }

   it('records the ask of a sent call until its reply settles', async () => {
      const { router, settle } = setup();
      const ask = stubAsk();
      const pending = router.invoke('op', {}, {
         ask,
         connection: KEY,
      });
      const record = router.pendingApproval('a', 'req-a');
      expect(record).toEqual({
         connection: KEY,
         ask,
         signal: expect.any(AbortSignal),
      });
      expect(record.signal.aborted).toBe(false);
      settle({
         ok: true,
         result: 1,
      });
      await pending;
      expect(router.pendingApproval('a', 'req-a')).toBeUndefined();
      expect(record.signal.aborted).toBe(true);
   });

   it('aborts the pending question when the reply settles', async () => {
      const { router, settle } = setup();
      const okCall = router.invoke('op', {}, {
         ask: stubAsk(),
         connection: KEY,
      });
      const okSignal = router.pendingApproval('a', 'req-a').signal;
      settle({
         ok: true,
         result: 1,
      });
      await okCall;
      expect(okSignal.aborted).toBe(true);
      const failedCall = router.invoke('op', {}, {
         ask: stubAsk(),
         connection: KEY,
      }).catch((error) => error);
      const failedSignal = router.pendingApproval('a', 'req-a').signal;
      settle({
         ok: false,
         error: {
            code: OP_FAILED,
            message: 'failed',
         },
      });
      expect((await failedCall).code).toBe(OP_FAILED);
      expect(failedSignal.aborted).toBe(true);
      expect(router.pendingApproval('a', 'req-a')).toBeUndefined();
   });

   it('aborts the pending question when the MCP request is cancelled', async () => {
      const { router, cancels, settle } = setup();
      const controller = new AbortController();
      const pending = router.invoke('op', {}, {
         ask: stubAsk(),
         connection: KEY,
         signal: controller.signal,
      });
      const record = router.pendingApproval('a', 'req-a');
      controller.abort();
      expect(record.signal.aborted).toBe(true);
      expect(cancels).toEqual([{ socketId: 'a', requestId: 'req-a' }]);
      settle({
         ok: true,
         result: 'late',
      });
      await pending;
      expect(cancels).toHaveLength(1);
   });

   it('aborts the pending question on timeout and on a gone endpoint', async () => {
      const { router, fail } = setup();
      const timedOut = router.invoke('op', {}, {
         ask: stubAsk(),
         connection: KEY,
      }).catch((error) => error);
      const timeoutSignal = router.pendingApproval('a', 'req-a').signal;
      fail(new EndpointTimeoutError('operation has timed out'));
      expect((await timedOut).code).toBe(ENDPOINT_TIMEOUT);
      expect(timeoutSignal.aborted).toBe(true);
      expect(router.pendingApproval('a', 'req-a')).toBeUndefined();
      const gone = router.invoke('op', {}, {
         ask: stubAsk(),
         connection: KEY,
      }).catch((error) => error);
      const goneSignal = router.pendingApproval('a', 'req-a').signal;
      fail(new EndpointGoneError('socket a disconnected'));
      expect((await gone).code).toBe(ENDPOINT_GONE);
      expect(goneSignal.aborted).toBe(true);
      expect(router.pendingApproval('a', 'req-a')).toBeUndefined();
   });

   it('keeps no record for a call without ask', async () => {
      const { router, settle } = setup();
      const pending = router.invoke('op', {}, { connection: KEY });
      expect(router.pendingApproval('a', 'req-a')).toBeUndefined();
      settle({
         ok: true,
         result: 1,
      });
      await pending;
   });

   it('keeps no record when prepare throws', async () => {
      const { router } = setup();
      const error = await router
         .invoke('op', {}, {
            ask: stubAsk(),
            connection: KEY,
            prepare: () => {
               throw new Error('prepare failed');
            },
         })
         .catch((cause) => cause);
      expect(error.message).toBe('prepare failed');
      expect(router.pendingApproval('a', 'req-a')).toBeUndefined();
   });

   it('invokeTool passes ask on', async () => {
      const { router, settle, listed } = setup();
      const ask = stubAsk();
      const pending = router.invokeTool('echo', {}, {
         listed,
         ask,
         connection: KEY,
      });
      expect(router.pendingApproval('a', 'req-a')).toEqual({
         connection: KEY,
         ask,
         signal: expect.any(AbortSignal),
      });
      settle({
         ok: true,
         result: 'ran',
      });
      await pending;
      expect(router.pendingApproval('a', 'req-a')).toBeUndefined();
   });

   it('dispose aborts and clears every pending question', async () => {
      const { router, settle } = setup();
      const pending = router.invoke('op', {}, {
         ask: stubAsk(),
         connection: KEY,
      });
      const record = router.pendingApproval('a', 'req-a');
      router.dispose();
      expect(record.signal.aborted).toBe(true);
      expect(router.pendingApproval('a', 'req-a')).toBeUndefined();
      settle({
         ok: true,
         result: 1,
      });
      await pending;
   });
});
