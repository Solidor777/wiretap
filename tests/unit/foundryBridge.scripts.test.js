import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { holdRegistryPushes, initFoundryBridge, bridgeState } from '~/bridge/foundryBridge.js';
import {
   BRIDGE_IDENTIFY,
   BRIDGE_INVOKE,
   BRIDGE_REGISTRY,
   GATE_DENIED,
   NOT_GM,
   OP_CALL_TOOL,
   OP_FAILED,
   OP_RUN_AGENT_SCRIPT,
   TOOL_GONE,
} from '$shared/protocol.js';
import { SCRIPT_API_VERSION, parseRegistryPayload } from '$shared/scripts.js';
import { createScriptRegistry, ScriptError } from '~/bridge/scripts/registry.js';
import { createPluginApi } from '~/bridge/pluginApi.js';
import { registerShippedSkills } from '~/bridge/shippedSkills.js';
import { createSkillRegistry } from '~/bridge/skillRegistry.js';
import { gateDenial, closedGateState } from '$shared/gates.js';
import { sha256Hex } from '$shared/skills.js';
import { script, skillEntry, skillText } from './scriptFixtures.js';

/**
 * Build a controllable fake Socket.IO socket that records emits and their ack callbacks.
 * @param {boolean} connected - Initial value of `socket.connected`.
 * @returns {object} The fake socket with `fire`, `emitted`, `registries` and `connected`.
 */
function makeFakeSocket(connected) {
   const handlers = {};
   const socket = {
      connected,
      emitted: [],
      get registries() {
         return socket.emitted.filter((entry) => entry.event === BRIDGE_REGISTRY);
      },
      on(event, fn) {
         (handlers[event] ??= []).push(fn);
      },
      emit(event, payload, ack) {
         socket.emitted.push({
            event,
            payload,
            ack,
         });
      },
      fire: (event, ...args) => Promise.all((handlers[event] ?? []).map((fn) => fn(...args))),
   };
   return socket;
}

/** @type {ReturnType<typeof createScriptRegistry>} The registry the bridge serves in a test. */
let registry;

/** @type {ReturnType<typeof createSkillRegistry>} The skill registry the bridge pushes in a test. */
let skills;

/**
 * Wire the bridge onto a fake socket with the test script and skill registries.
 * @param {object} socket - The fake socket.
 * @returns {void}
 */
function wire(socket) {
   initFoundryBridge(
      { onSocket: (listener) => listener(socket) },
      {
         scripts: registry,
         skills,
      },
   );
}

/**
 * Answer the latest identify of a socket with an ok ack.
 * @param {object} socket - The fake socket.
 * @returns {void}
 */
function acceptIdentify(socket) {
   const identifies = socket.emitted.filter((entry) => entry.event === BRIDGE_IDENTIFY);
   identifies.at(-1).ack({ ok: true });
}

/** @type {Record<string, unknown>} The stored gate setting values the fake game returns. */
let stored;

beforeEach(() => {
   stored = {};
   bridgeState.identified = false;
   registry = createScriptRegistry({ log: () => {} });
   skills = createSkillRegistry({ log: () => {} });
   globalThis.game = {
      user: {
         id: 'u1',
         name: 'Gamemaster',
         isGM: true,
      },
      settings: {
         get: (module, key) => {
            if (key === 'endpointKind') {
               return 'human';
            }
            return Object.hasOwn(stored, key) ? stored[key] : key === 'allowedPluginModules' ? '' : false;
         },
      },
   };
   globalThis.foundry = { utils: { AsyncFunction: (async function () {}).constructor } };
   vi.spyOn(console, 'error').mockImplementation(() => {});
   vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
   delete globalThis.game;
   delete globalThis.foundry;
   vi.restoreAllMocks();
});

describe('bridge:registry push', () => {
   it('sends the registry after an ok identify ack, as { apiVersion, scripts, skills } with an ack callback', () => {
      registry.register(script('alpha'), async () => 'a');
      registry.register(script('beta', { mutates: true }), async () => 'b');
      const socket = makeFakeSocket(true);
      wire(socket);
      expect(socket.registries).toHaveLength(0);
      acceptIdentify(socket);
      expect(socket.registries).toHaveLength(1);
      const [sent] = socket.registries;
      expect(sent.payload).toEqual({
         apiVersion: SCRIPT_API_VERSION,
         scripts: [
            script('alpha'),
            script('beta', { mutates: true }),
         ],
         skills: [],
      });
      expect(typeof sent.ack).toBe('function');
      expect(parseRegistryPayload(sent.payload).ok).toBe(true);
   });

   it('sends a payload with no handler or function on it', () => {
      registry.register(script('alpha'), async () => 'a');
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      expect(JSON.parse(JSON.stringify(socket.registries[0].payload))).toEqual(socket.registries[0].payload);
   });

   it('sends an empty script list when nothing is registered', () => {
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      expect(socket.registries[0].payload).toEqual({
         apiVersion: SCRIPT_API_VERSION,
         scripts: [],
         skills: [],
      });
   });

   it('sends nothing before the identify is acked or when the identify is refused', () => {
      registry.register(script('alpha'), async () => 'a');
      const socket = makeFakeSocket(true);
      wire(socket);
      socket.emitted[0].ack({
         ok: false,
         error: {
            code: NOT_GM,
            message: 'no',
         },
      });
      expect(socket.registries).toHaveLength(0);
   });

   it('does not send for an identify ack of an earlier attempt', () => {
      const socket = makeFakeSocket(true);
      wire(socket);
      socket.fire('connect');
      socket.emitted[0].ack({ ok: true });
      expect(socket.registries).toHaveLength(0);
      socket.emitted[1].ack({ ok: true });
      expect(socket.registries).toHaveLength(1);
   });

   it('sends the full list again when a script registers while identified', async () => {
      registry.register(script('alpha'), async () => 'a');
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      registry.register(script('beta'), async () => 'b');
      await Promise.resolve();
      expect(socket.registries).toHaveLength(2);
      expect(socket.registries[1].payload.scripts.map((definition) => definition.name)).toEqual([
         'alpha',
         'beta',
      ]);
   });

   it('sends one registry for the scripts registered in the same tick', async () => {
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      expect(socket.registries).toHaveLength(1);
      registry.register(script('alpha'), async () => 'a');
      registry.register(script('beta'), async () => 'b');
      registry.register(script('gamma'), async () => 'c');
      expect(socket.registries).toHaveLength(1);
      await Promise.resolve();
      expect(socket.registries).toHaveLength(2);
      expect(socket.registries[1].payload.scripts.map((definition) => definition.name)).toEqual([
         'alpha',
         'beta',
         'gamma',
      ]);
   });

   it('does not send a change before the identify ack, and the ack carries it', () => {
      const socket = makeFakeSocket(true);
      wire(socket);
      registry.register(script('alpha'), async () => 'a');
      expect(socket.registries).toHaveLength(0);
      acceptIdentify(socket);
      expect(socket.registries).toHaveLength(1);
      expect(socket.registries[0].payload.scripts).toHaveLength(1);
   });

   it('does not send a change while the socket is disconnected', async () => {
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      socket.connected = false;
      socket.fire('disconnect');
      registry.register(script('alpha'), async () => 'a');
      await Promise.resolve();
      expect(socket.registries).toHaveLength(1);
   });

   it('does not emit while the socket reports itself disconnected, before the disconnect event', async () => {
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      socket.connected = false;
      registry.register(script('alpha'), async () => 'a');
      await Promise.resolve();
      expect(socket.registries).toHaveLength(1);
   });

   it('sends the registry again on reconnect once the new identify is acked', () => {
      registry.register(script('alpha'), async () => 'a');
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      socket.connected = false;
      socket.fire('disconnect');
      socket.connected = true;
      socket.fire('connect');
      expect(socket.registries).toHaveLength(1);
      acceptIdentify(socket);
      expect(socket.registries).toHaveLength(2);
      expect(socket.registries[1].payload.scripts).toHaveLength(1);
   });

   it('does not send a refused registration', async () => {
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      registry.register(script('bad name'), async () => 'a');
      await Promise.resolve();
      expect(socket.registries).toHaveLength(1);
   });

   it('pushes a plugin tool registered while disconnected with the next identify', async () => {
      registry.register(script('alpha'), async () => 'a');
      const socket = makeFakeSocket(false);
      wire(socket);
      expect(
         registry.register(
            script('my-mod__tool', { moduleId: 'my-mod' }),
            async () => 'p',
            'plugin',
         ).ok,
      ).toBe(true);
      await Promise.resolve();
      expect(socket.registries).toHaveLength(0);
      socket.connected = true;
      socket.fire('connect');
      acceptIdentify(socket);
      expect(socket.registries).toHaveLength(1);
      expect(socket.registries[0].payload.scripts.map((definition) => definition.name)).toEqual([
         'alpha',
         'my-mod__tool',
      ]);
   });

   it('leaves a plugin tool with a very large description out of the push, and keeps the shipped tools', () => {
      registry.register(script('alpha'), async () => 'a');
      expect(
         registry.register(
            script('my-mod__huge', {
               moduleId: 'my-mod',
               description: 'd'.repeat(950_000),
            }),
            async () => 'p',
            'plugin',
         ).ok,
      ).toBe(true);
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      expect(socket.registries[0].payload).toEqual({
         apiVersion: SCRIPT_API_VERSION,
         scripts: [script('alpha')],
         skills: [],
      });
   });

   it('leaves out a large plugin tool registered first and keeps the later small plugin tools', () => {
      /** @type {import('vitest').Mock} The registry's log sink. */
      const log = vi.fn();
      registry = createScriptRegistry({ log });
      expect(
         registry.register(
            script('big-mod__huge', {
               moduleId: 'big-mod',
               description: 'd'.repeat(950_000),
            }),
            async () => 'h',
            'plugin',
         ).ok,
      ).toBe(true);
      registry.register(script('alpha'), async () => 'a');
      for (const name of ['small-a__tool', 'small-b__tool']) {
         expect(
            registry.register(
               script(name, { moduleId: name.split('__')[0] }),
               async () => 's',
               'plugin',
            ).ok,
         ).toBe(true);
      }
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      expect(socket.registries[0].payload.scripts.map((definition) => definition.name)).toEqual([
         'alpha',
         'small-a__tool',
         'small-b__tool',
      ]);
      expect(
         log.mock.calls.map(([line]) => line).filter((line) => line.includes('registry push left out')),
      ).toEqual([
         'Wiretap | registry push left out plugin tool "big-mod__huge": the registry message would exceed 900000 ' +
            'bytes (the sidecar\'s Socket.IO message bound is 1000000 bytes)',
      ]);
   });

   it('leaves out the later of two equal-size plugin tools first, and keeps the shipped tools', () => {
      /** @type {import('vitest').Mock} The registry's log sink. */
      const log = vi.fn();
      registry = createScriptRegistry({ log });
      registry.register(script('alpha'), async () => 'a');
      for (const name of ['mod-a__tool', 'mod-b__tool']) {
         expect(
            registry.register(
               script(name, {
                  moduleId: name.split('__')[0],
                  description: 'd'.repeat(500_000),
               }),
               async () => 'p',
               'plugin',
            ).ok,
         ).toBe(true);
      }
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      expect(socket.registries[0].payload.scripts.map((definition) => definition.name)).toEqual([
         'alpha',
         'mod-a__tool',
      ]);
      expect(
         log.mock.calls.map(([line]) => line).filter((line) => line.includes('registry push left out')),
      ).toHaveLength(1);
      expect(log.mock.calls.flat().join('\n')).toContain('left out plugin tool "mod-b__tool"');
   });

   it('sends the full list again when a skill registers while identified', async () => {
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      expect(skills.register(skillEntry(), 'plugin').ok).toBe(true);
      expect(socket.registries).toHaveLength(1);
      await Promise.resolve();
      expect(socket.registries).toHaveLength(2);
      expect(socket.registries[1].payload.skills).toEqual([skillEntry()]);
   });

   it('sends one registry for a script and a skill registered in the same task', async () => {
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      registry.register(script('alpha'), async () => 'a');
      expect(skills.register(skillEntry(), 'plugin').ok).toBe(true);
      await Promise.resolve();
      expect(socket.registries).toHaveLength(2);
      expect(socket.registries[1].payload.scripts.map((definition) => definition.name)).toEqual(['alpha']);
      expect(socket.registries[1].payload.skills.map((entry) => entry.name)).toEqual(['my-mod__guide']);
   });

   it('pushes a change once per wiring when the bridge is wired twice', async () => {
      const socket = makeFakeSocket(true);
      wire(socket);
      wire(socket);
      acceptIdentify(socket);
      const before = socket.registries.length;
      registry.register(script('alpha'), async () => 'a');
      await Promise.resolve();
      expect(socket.registries.length - before).toBe(1);
   });
});

describe('bridge:registry pushes held for the registerTools hook', () => {
   /**
    * Build a file reader that answers each read in its own timer callback, the way the Foundry server's replies
    * arrive one by one: each `SKILL.md` is read as a skill named by its folder, and any other file (the shipped
    * skill's reference file) as a fixed synthetic text.
    * @returns {(path: string) => Promise<string>} Resolves a path's text after a delay one step longer than the last
    * read's.
    */
   function separateReplyReader() {
      /** @type {number} The delay of the next read in milliseconds, so the reads resolve one after another. */
      let delay = 0;
      return (path) => {
         delay += 1;
         /** @type {RegExpExecArray | null} The skill folder's name when the path is a `SKILL.md`. */
         const match = /([^/]+)\/SKILL\.md$/.exec(path);
         return new Promise((resolve) => {
            setTimeout(() => resolve(match === null ? '# MOCK_REFERENCE\n' : skillText(match[1])), delay);
         });
      };
   }

   /**
    * Run the GM ready sequence on a connected fake socket: register a shipped script, start reading the shipped
    * skill, wire the bridge, hold the pushes, register one plugin tool and two plugin skills as a hook would, answer
    * the identify, and release the hold once the shipped skill and the hook's registrations have settled.
    * @param {object} socket - The fake socket.
    * @returns {Promise<void>} Resolves once the hold is released.
    */
   async function reloadSequence(socket) {
      /** @type {(path: string) => Promise<string>} The reader of the shipped and plugin skill files. */
      const readText = separateReplyReader();
      const api = createPluginApi({
         registry,
         skills,
         isModuleActive: () => true,
         isGM: () => true,
         readText,
      });
      registry.register(script('alpha'), async () => 'a');
      /** @type {Promise<unknown>} The shipped skill's registration. */
      const shipped = registerShippedSkills({
         skills,
         readText,
      });
      wire(socket);
      /** @type {() => void} Ends the hold. */
      const release = holdRegistryPushes();
      // The hold is shared module state: a failure inside it must still end it, or the next test's pushes stay held.
      try {
         expect(
            api.registerTool({
               ...script('tool'),
               moduleId: 'my-mod',
               handler: async () => 't',
            }).ok,
         ).toBe(true);
         void api.registerSkill({
            moduleId: 'my-mod',
            name: 'guide',
            files: ['skills/guide/SKILL.md'],
         });
         void api.registerSkill({
            moduleId: 'my-mod',
            name: 'second',
            files: ['skills/second/SKILL.md'],
         });
         acceptIdentify(socket);
         await Promise.allSettled([
            shipped,
            skills.settled(),
         ]);
      } finally {
         release();
      }
   }

   it('sends one push carrying every tool and skill after a reload', async () => {
      const socket = makeFakeSocket(true);
      await reloadSequence(socket);
      await Promise.resolve();
      expect(socket.registries).toHaveLength(1);
      expect(socket.registries[0].payload.scripts.map((definition) => definition.name)).toEqual([
         'alpha',
         'my-mod__tool',
      ]);
      expect(socket.registries[0].payload.skills.map((entry) => entry.name)).toEqual([
         'wiretap',
         'my-mod__guide',
         'my-mod__second',
      ]);
   });

   it('sends nothing on release when no identified endpoint wanted a push, and the identify ack pushes', () => {
      const socket = makeFakeSocket(true);
      wire(socket);
      /** @type {() => void} Ends the hold. */
      const release = holdRegistryPushes();
      try {
         registry.register(script('alpha'), async () => 'a');
      } finally {
         release();
      }
      expect(socket.registries).toHaveLength(0);
      acceptIdentify(socket);
      expect(socket.registries).toHaveLength(1);
   });

   it('pushes a registration made after the release on its own', async () => {
      const socket = makeFakeSocket(true);
      await reloadSequence(socket);
      await Promise.resolve();
      registry.register(script('later'), async () => 'l');
      expect(socket.registries).toHaveLength(1);
      await Promise.resolve();
      expect(socket.registries).toHaveLength(2);
      expect(socket.registries[1].payload.scripts.map((definition) => definition.name)).toContain('later');
   });
});

describe('bridge:registry ack', () => {
   /**
    * Send the registry and answer it.
    * @param {object} answer - The sidecar's ack.
    * @returns {void}
    */
   function answerRegistry(answer) {
      registry.register(script('alpha'), async () => 'a');
      const socket = makeFakeSocket(true);
      wire(socket);
      acceptIdentify(socket);
      socket.registries[0].ack(answer);
   }

   it('stays quiet when every script was accepted', () => {
      answerRegistry({ ok: true, accepted: 1, refused: 0 });
      expect(console.warn).not.toHaveBeenCalled();
      expect(console.error).not.toHaveBeenCalled();
   });

   it('logs the refused count when the sidecar refused entries', () => {
      answerRegistry({ ok: true, accepted: 0, refused: 1 });
      const logged = console.warn.mock.calls.flat().join(' ');
      expect(logged).toContain('refused 1');
      expect(logged).toContain('accepted 0');
   });

   it('names each refused script and skill in the warning', () => {
      answerRegistry({
         ok: true,
         accepted: 2,
         refused: 1,
         skillsAccepted: 0,
         skillsRefused: 1,
         refusals: [
            {
               name: 'mock_a',
               reason: 'MOCK reason',
            },
         ],
         skillRefusals: [
            {
               name: 'mock-skill',
               reason: 'MOCK skill reason',
            },
         ],
      });
      expect(console.warn).toHaveBeenCalledTimes(1);
      expect(console.warn.mock.calls[0][0]).toBe(
         'Wiretap | bridge registry: the sidecar accepted 2 and refused 1 scripts, accepted 0 and refused 1 '
            + 'skills; the first refusals follow, and the sidecar log has them all.\nRefused scripts:\n'
            + '  mock_a: MOCK reason\n'
            + 'Refused skills:\n  mock-skill: MOCK skill reason',
      );
   });

   it('lists only the skills when no script was refused', () => {
      answerRegistry({
         ok: true,
         accepted: 2,
         refused: 0,
         skillsAccepted: 1,
         skillsRefused: 1,
         skillRefusals: [
            {
               name: 'mock-skill',
               reason: 'MOCK skill reason',
            },
         ],
      });
      expect(console.warn.mock.calls).toEqual([
         [
            'Wiretap | bridge registry: the sidecar accepted 2 and refused 0 scripts, accepted 1 and refused 1 '
               + 'skills; the first refusals follow, and the sidecar log has them all.\nRefused skills:\n'
               + '  mock-skill: MOCK skill reason',
         ],
      ]);
   });

   it('logs the code and message of a failed registry', () => {
      answerRegistry({ ok: false, error: { code: OP_FAILED, message: 'apiVersion must be 1' } });
      const logged = console.error.mock.calls.flat().join(' ');
      expect(logged).toContain(OP_FAILED);
      expect(logged).toContain('apiVersion must be 1');
   });

   it('logs a registry refusal that carries no reason', () => {
      answerRegistry(undefined);
      expect(console.error.mock.calls.flat().join(' ')).toContain('UNKNOWN');
   });
});

describe('callTool op through the bridge', () => {
   /**
    * Invoke an op on a wired bridge.
    * @param {object} payload - The `{ op, params }` of the invocation.
    * @returns {Promise<object>} The ack the client sent.
    */
   async function invoke(payload) {
      const socket = makeFakeSocket(true);
      wire(socket);
      const ack = vi.fn();
      await socket.fire(BRIDGE_INVOKE, { ...payload, requestId: 'r1' }, ack);
      expect(ack).toHaveBeenCalledTimes(1);
      return ack.mock.calls[0][0];
   }

   it('acks the result of a registered script', async () => {
      registry.register(script('echo'), async (args) => ({ echoed: args.text }));
      expect(await invoke({ op: OP_CALL_TOOL, params: { name: 'echo', arguments: { text: 'hi' } } })).toEqual({
         ok: true,
         result: { echoed: 'hi' },
      });
   });

   it('acks a gate denial with GATE_DENIED and the denial text, and never runs the handler', async () => {
      const handler = vi.fn(async () => 'ran');
      registry.register(script('macro', { gate: 'allowMacroExecution' }), handler);
      const ack = await invoke({ op: OP_CALL_TOOL, params: { name: 'macro', arguments: { text: 'x' } } });
      expect(ack.ok).toBe(false);
      expect(ack.error.code).toBe(GATE_DENIED);
      expect(ack.error.message).toMatch(/allowMacroExecution/);
      expect(handler).not.toHaveBeenCalled();
   });

   it('acks invalid arguments with ARGS_INVALID', async () => {
      registry.register(script('echo'), async () => 'ran');
      const ack = await invoke({ op: OP_CALL_TOOL, params: { name: 'echo', arguments: { text: 1 } } });
      expect(ack).toEqual({
         ok: false,
         error: {
            code: 'ARGS_INVALID',
            message: 'text: expected a string',
         },
      });
   });

   it('acks an unregistered name with TOOL_GONE', async () => {
      const ack = await invoke({ op: OP_CALL_TOOL, params: { name: 'missing', arguments: {} } });
      expect(ack.ok).toBe(false);
      expect(ack.error.code).toBe(TOOL_GONE);
   });

   it('acks the code of a ScriptError and OP_FAILED for any other error', async () => {
      registry.register(script('coded'), async () => {
         throw new ScriptError('BAD_THING', 'a bad thing');
      });
      registry.register(script('plain'), async () => {
         const error = new Error('plain failure');
         error.code = 'ENOENT';
         throw error;
      });
      expect((await invoke({ op: OP_CALL_TOOL, params: { name: 'coded', arguments: { text: 'x' } } })).error).toEqual({
         code: 'BAD_THING',
         message: 'a bad thing',
      });
      expect((await invoke({ op: OP_CALL_TOOL, params: { name: 'plain', arguments: { text: 'x' } } })).error).toEqual({
         code: OP_FAILED,
         message: 'plain failure',
      });
   });

   it('acks the validation failures of a ScriptError, at most 10 with the true count', async () => {
      registry.register(script('invalid'), async () => {
         throw new ScriptError('VALIDATION_FAILED', 'Data is invalid.', {
            failures: Array.from({ length: 30 }, (_, index) => ({
               path: `system.field${index}`,
               message: 'x'.repeat(2000),
            })),
            failureCount: 30,
         });
      });
      const ack = await invoke({ op: OP_CALL_TOOL, params: { name: 'invalid', arguments: { text: 'x' } } });
      expect(ack.error.code).toBe('VALIDATION_FAILED');
      expect(ack.error.failures).toHaveLength(10);
      expect(ack.error.failureCount).toBe(30);
      for (const failure of ack.error.failures) {
         expect(new TextEncoder().encode(failure.message).length).toBeLessThanOrEqual(160);
         expect(new TextEncoder().encode(failure.path).length).toBeLessThanOrEqual(160);
      }
   });

   it('acks no failures key for a ScriptError that has none', async () => {
      registry.register(script('coded'), async () => {
         throw new ScriptError('BAD_THING', 'a bad thing', {});
      });
      const ack = await invoke({ op: OP_CALL_TOOL, params: { name: 'coded', arguments: { text: 'x' } } });
      expect(Object.keys(ack.error).sort()).toEqual([
         'code',
         'message',
      ]);
   });

   it('bounds the error message to 256 bytes', async () => {
      registry.register(script('wordy'), async () => {
         throw new Error('é'.repeat(10_000));
      });
      const ack = await invoke({ op: OP_CALL_TOOL, params: { name: 'wordy', arguments: { text: 'x' } } });
      expect(new TextEncoder().encode(ack.error.message).length).toBeLessThanOrEqual(256);
      expect(ack.error.message.length).toBeGreaterThan(10);
   });

   it('acks a thrown non-error value with its text', async () => {
      registry.register(script('throws_text'), async () => {
         throw 'just text';
      });
      const ack = await invoke({ op: OP_CALL_TOOL, params: { name: 'throws_text', arguments: { text: 'x' } } });
      expect(ack.error).toEqual({
         code: OP_FAILED,
         message: 'just text',
      });
   });

   it('acks a throw whose text cannot be read', async () => {
      registry.register(script('hostile'), async () => {
         throw Object.create(null);
      });
      const ack = await invoke({ op: OP_CALL_TOOL, params: { name: 'hostile', arguments: { text: 'x' } } });
      expect(ack.ok).toBe(false);
      expect(ack.error.code).toBe(OP_FAILED);
      expect(typeof ack.error.message).toBe('string');
   });

   it('bounds the unknown-op message even for a hostile op name', async () => {
      const ack = await invoke({ op: `x${'y'.repeat(10_000)}`, params: {} });
      expect(new TextEncoder().encode(ack.error.message).length).toBeLessThanOrEqual(256);
   });
});

describe('runAgentScript op through the bridge', () => {
   it('acks the result of a saved script, and a denial once allowAgentScripts is off', async () => {
      stored.allowAgentScripts = true;
      const socket = makeFakeSocket(true);
      wire(socket);
      /** @type {string} The saved code. */
      const code = 'return 1;';
      /** @type {object} A valid run request for the code. */
      const request = {
         op: OP_RUN_AGENT_SCRIPT,
         params: {
            name: 'agent__one',
            version: 1,
            sha256: sha256Hex(code),
            code,
            definition: script('agent__one', {
               inputSchema: {
                  type: 'object',
                  properties: {},
               },
            }),
            args: {},
         },
         requestId: 'r1',
      };
      const ok = vi.fn();
      await socket.fire(BRIDGE_INVOKE, request, ok);
      expect(ok).toHaveBeenCalledWith({
         ok: true,
         result: 1,
      });
      stored.allowAgentScripts = false;
      const denied = vi.fn();
      await socket.fire(BRIDGE_INVOKE, request, denied);
      expect(denied).toHaveBeenCalledWith({
         ok: false,
         error: {
            code: GATE_DENIED,
            message: gateDenial(closedGateState(), 'allowAgentScripts').message,
         },
      });
   });
});
