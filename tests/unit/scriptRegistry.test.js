import { describe, it, expect, vi } from 'vitest';
import { definitionBytes } from '$shared/scripts.js';
import { createScriptRegistry, registerScript, scriptRegistry, ScriptError } from '~/bridge/scripts/registry.js';
import { paddedSchema, script } from './scriptFixtures.js';

/**
 * Build a registry whose log lines are collected.
 * @returns {{ registry: ReturnType<typeof createScriptRegistry>, lines: string[] }} The registry and its log.
 */
function make() {
   /** @type {string[]} The log lines. */
   const lines = [];
   return {
      registry: createScriptRegistry({ log: (line) => lines.push(line) }),
      lines,
   };
}

/** @type {RegExp} C0 and C1 control characters and the Unicode line separators. */
const CONTROL_PATTERN = new RegExp(`[\u0000-\u001f\u007f-\u009f${String.fromCharCode(0x2028, 0x2029)}]`);

/**
 * A handler that does nothing, for definitions whose handler is not exercised.
 * @type {() => Promise<null>}
 */
const noop = async () => null;

describe('script registry: registration', () => {
   it('accepts a valid script and stores a normalized definition without the handler', () => {
      const { registry, lines } = make();
      const outcome = registry.register(script('alpha', { gate: 'allowUserWrites', extra: 'ignored' }), noop);
      expect(outcome).toEqual({
         ok: true,
         name: 'alpha',
      });
      expect(lines).toEqual([]);
      expect(registry.definitions()).toEqual([script('alpha', { gate: 'allowUserWrites' })]);
      expect(registry.get('alpha').handler).toBe(noop);
      expect(registry.get('alpha').definition.name).toBe('alpha');
   });

   it('keeps requiresUserInteraction in definitions() of a registered script', () => {
      const { registry } = make();
      registry.register(script('alpha', { requiresUserInteraction: true }), noop);
      expect(registry.definitions()[0].requiresUserInteraction).toBe(true);
   });

   it('keeps registration order in the definitions it lists', () => {
      const { registry } = make();
      registry.register(script('b_script'), noop);
      registry.register(script('a_script'), noop);
      expect(registry.definitions().map((definition) => definition.name)).toEqual([
         'b_script',
         'a_script',
      ]);
   });

   it('is not changed by a later change to the object it was given', () => {
      const { registry } = make();
      const given = script('alpha');
      registry.register(given, noop);
      given.inputSchema.properties.text.type = 'number';
      given.name = 'beta';
      expect(registry.definitions()[0].inputSchema.properties.text.type).toBe('string');
      expect(registry.definitions()[0].name).toBe('alpha');
      expect(registry.get('alpha').validate({ text: 'x' }).ok).toBe(true);
   });

   it('lists copies, so a caller cannot change the registry through them', () => {
      const { registry } = make();
      registry.register(script('alpha'), noop);
      registry.definitions()[0].inputSchema.properties.text.type = 'number';
      registry.definitions().pop();
      expect(registry.definitions()).toHaveLength(1);
      expect(registry.definitions()[0].inputSchema.properties.text.type).toBe('string');
   });

   it('accepts a script with a description over the target and logs the warning', () => {
      const { registry, lines } = make();
      const outcome = registry.register(script('alpha', { description: 'd'.repeat(200) }), noop);
      expect(outcome.ok).toBe(true);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/alpha/);
      expect(lines[0]).toMatch(/160/);
   });

   it('answers get for an unknown or inherited name with undefined', () => {
      const { registry } = make();
      registry.register(script('alpha'), noop);
      expect(registry.get('beta')).toBeUndefined();
      expect(registry.get('constructor')).toBeUndefined();
      expect(registry.get('__proto__')).toBeUndefined();
      expect(registry.get(undefined)).toBeUndefined();
   });
});

describe('script registry: refusals', () => {
   /** @type {Array<[string, unknown, RegExp]>} Label, definition and the expected reason. */
   const INVALID = [
      [
         'a name over 50 characters',
         script('a'.repeat(51)),
         /1 to 50 characters/,
      ],
      [
         'a reserved name',
         script('read_handle'),
         /reserved/,
      ],
      [
         'a missing mutates',
         script('alpha', { mutates: undefined }),
         /mutates/,
      ],
      [
         'an unknown gate',
         script('alpha', { gate: 'allowEverything' }),
         /gate/,
      ],
      [
         'a plugin-only moduleId',
         script('alpha', { moduleId: 'some-module' }),
         /moduleId/,
      ],
      [
         'a client-side requires none',
         script('alpha', { requires: 'none' }),
         /sidecar/,
      ],
      [
         'a schema construct the sidecar refuses',
         script('alpha', { inputSchema: { type: 'object', properties: { a: { type: 'string', pattern: '^a' } } } }),
         /pattern/,
      ],
      [
         'a non-object definition',
         'alpha',
         /object/,
      ],
      [
         'a null definition',
         null,
         /object/,
      ],
   ];

   it.each(INVALID)('refuses %s with a logged reason and no registration', (label, definition, reason) => {
      const { registry, lines } = make();
      const outcome = registry.register(definition, noop);
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toMatch(reason);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('Wiretap | script registry refused');
      expect(lines[0]).toContain(outcome.reason);
      expect(registry.definitions()).toEqual([]);
   });

   it.each([
      undefined,
      null,
      'handler',
      {},
   ])('refuses a handler that is %j', (handler) => {
      const { registry, lines } = make();
      const outcome = registry.register(script('alpha'), handler);
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toMatch(/handler/);
      expect(lines).toHaveLength(1);
      expect(registry.definitions()).toEqual([]);
   });

   it('refuses a repeated name and keeps the first script', () => {
      const { registry } = make();
      const first = async () => 'first';
      registry.register(script('alpha'), first);
      const outcome = registry.register(script('alpha', { version: '2.0.0' }), noop);
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toMatch(/already registered/);
      expect(registry.get('alpha').handler).toBe(first);
      expect(registry.definitions()[0].version).toBe('1.0.0');
   });

   it('accepts 100 scripts', () => {
      const { registry } = make();
      for (let index = 0; index < 100; index += 1) {
         expect(registry.register(script(`tool_${index}`), () => null).ok).toBe(true);
      }
      expect(registry.definitions()).toHaveLength(100);
   });

   it('registers a plugin script and logs one warning line per guideline', () => {
      const { registry, lines } = make();
      const outcome = registry.register(
         script('my-mod__big', {
            moduleId: 'my-mod',
            description: 'd'.repeat(200),
            inputSchema: paddedSchema(1500),
         }),
         () => null,
         'plugin',
      );
      expect(outcome).toEqual({
         ok: true,
         name: 'my-mod__big',
      });
      expect(lines).toEqual([
         'Wiretap | script registry warning for "my-mod__big": description is 200 characters, over the ' +
            '160-character target',
         expect.stringMatching(
            new RegExp(
               '^Wiretap \\| script registry warning for "my-mod__big": listed definition is \\d+ bytes, over the ' +
                  '800-byte guideline$',
            ),
         ),
      ]);
   });

   it('logs schema warnings between the validator warnings and the listed-size warning', () => {
      const { registry, lines } = make();
      /**
       * @type {object} A schema of 40 short properties: over both the 32-property guideline and the 800-byte listed
       * guideline.
       */
      const inputSchema = {
         type: 'object',
         properties: Object.fromEntries(
            Array.from({ length: 40 }, (unused, index) => [
               `p${index}`,
               { type: 'string' },
            ]),
         ),
      };
      const outcome = registry.register(
         script('my-mod__wide', {
            moduleId: 'my-mod',
            description: 'd'.repeat(200),
            inputSchema,
         }),
         () => null,
         'plugin',
      );
      expect(outcome.ok).toBe(true);
      expect(lines).toEqual([
         'Wiretap | script registry warning for "my-mod__wide": description is 200 characters, over the ' +
            '160-character target',
         'Wiretap | script registry warning for "my-mod__wide": an object schema has 40 properties, over the ' +
            '32-property guideline',
         expect.stringMatching(/listed definition is \d+ bytes, over the 800-byte guideline$/),
      ]);
   });

   it('refuses on the plugin route what a plugin cannot work without', () => {
      const { registry } = make();
      const def = script('my-mod__tool', { moduleId: 'my-mod' });
      expect(registry.register(def, 'not a function', 'plugin').reason).toBe('handler must be a function');
      expect(
         registry.register(
            {
               ...def,
               requires: 'none',
            },
            () => null,
            'plugin',
         ).ok,
      ).toBe(false);
      expect(registry.register(script('my-mod__tool'), () => null, 'plugin').reason).toContain('moduleId must be');
      expect(registry.register(def, () => null, 'plugin').ok).toBe(true);
      expect(registry.register(def, () => null, 'plugin').reason).toBe(
         'name "my-mod__tool" is already registered: choose another tool name',
      );
   });

   it('registers a shipped definition listed at 900 bytes and logs the guideline warning', () => {
      const { registry, lines } = make();
      /** @type {{ ok: boolean, name?: string }} The outcome of the registration. */
      const outcome = registry.register(script('padded_script', {
         description: 'd'.repeat(20),
         inputSchema: bigSchema(900),
      }), noop);
      expect(outcome).toEqual({
         ok: true,
         name: 'padded_script',
      });
      expect(lines).toEqual([
         expect.stringMatching(new RegExp(
            '^Wiretap \\| script registry warning for "padded_script": listed definition is \\d+ bytes, ' +
               'over the 800-byte guideline$',
         )),
      ]);
      expect(registry.definitions().map((definition) => definition.name)).toEqual(['padded_script']);
   });

   it('registers a shipped script past the version, description and budget best practices, one warning each', () => {
      const { registry, lines } = make();
      /** @type {{ ok: boolean, name?: string }} The outcome of the registration. */
      const outcome = registry.register(script('alpha', {
         version: 'one',
         description: 'd'.repeat(241),
         inputSchema: { type: 'object' },
         result: { budgetBytes: 16001 },
      }), noop);
      expect(outcome.ok).toBe(true);
      expect(lines).toEqual([
         'Wiretap | script registry warning for "alpha": version is not semver-like (MAJOR.MINOR.PATCH, for example ' +
            '1.0.0)',
         'Wiretap | script registry warning for "alpha": description is 241 characters, over the 240-character ' +
            'guideline',
         'Wiretap | script registry warning for "alpha": result.budgetBytes is 16001, over the 16000-byte result ' +
            'cap; the cap applies',
      ]);
      expect(registry.definitions()[0].result).toEqual({ budgetBytes: 16000 });
   });

   it('registers an agent-source script listed over 800 bytes with the guideline warning', () => {
      const { registry, lines } = make();
      expect(registry.register(script('agent__big', { inputSchema: paddedSchema(1500) }), noop, 'agent').ok).toBe(true);
      expect(lines).toEqual([
         expect.stringMatching(new RegExp(
            '^Wiretap \\| script registry warning for "agent__big": listed definition is \\d+ bytes, ' +
               'over the 800-byte guideline$',
         )),
      ]);
   });

   it('refuses a schema too deep to walk with the processing reason and registers nothing', () => {
      const { registry, lines } = make();
      /** @type {object} A schema nested 20,000 object levels deep. */
      let inputSchema = { type: 'string' };
      for (let level = 0; level < 20_000; level += 1) {
         inputSchema = {
            type: 'object',
            properties: { n: inputSchema },
         };
      }
      /** @type {{ ok: boolean, reason?: string }} The outcome of the registration. */
      const outcome = registry.register(script('deep_tool', { inputSchema }), noop);
      expect(outcome).toEqual({
         ok: false,
         reason: 'the schema could not be processed: it nests deeper than this process can walk',
      });
      expect(lines).toHaveLength(1);
      expect(registry.definitions()).toEqual([]);
   });

   it('refuses a plugin schema too large to walk before it measures the listed size', () => {
      const { registry, lines } = make();
      /**
       * @type {object} One object reused at each of 21 levels: a few dozen objects in memory, but 2^22 - 1
       * (4,194,303) nodes when walked or serialized. That is past the process ceiling, yet a walk with no ceiling still
       * ends, so a broken ceiling fails this test instead of hanging the run: the per-test limit cannot stop a walk
       * that never yields.
       */
      let inputSchema = { type: 'string' };
      for (let level = 0; level < 21; level += 1) {
         inputSchema = {
            type: 'object',
            properties: {
               a: inputSchema,
               b: inputSchema,
            },
         };
      }
      /** @type {string} The refusal reason for a schema past the process ceiling. */
      const reason = 'the schema could not be processed: it expands to more than 1000000 nodes, more than this ' +
         'process can walk';
      /** @type {typeof JSON.stringify} The real serializer, which the spy calls for every other value. */
      const stringify = JSON.stringify;
      /**
       * @type {import('vitest').MockInstance} A serializer that throws at once when handed this schema, directly or as
       * the inputSchema of its argument. Serializing the schema never returns (it walks every expanded node), and the
       * per-test limit cannot interrupt code that never yields, so a registry that serializes before it refuses fails
       * here instead of hanging the run.
       */
      const spy = vi.spyOn(JSON, 'stringify').mockImplementation((value, replacer, space) => {
         if (value === inputSchema || value?.inputSchema === inputSchema) {
            throw new TypeError('the test schema was serialized before the registry refused it');
         }
         return stringify(value, replacer, space);
      });
      try {
         /** @type {{ ok: boolean, reason?: string }} The outcome of the registration. */
         const outcome = registry.register(
            script('my-mod__huge', {
               moduleId: 'my-mod',
               inputSchema,
            }),
            noop,
            'plugin',
         );
         expect(outcome).toEqual({
            ok: false,
            reason,
         });
         expect(lines).toEqual([`Wiretap | script registry refused "my-mod__huge": ${reason}`]);
         expect(registry.definitions()).toEqual([]);
      } finally {
         spy.mockRestore();
      }
   }, 5000);

   it('registers a definition within the budget as received but over it as listed, with the size warning', () => {
      const { registry, lines } = make();
      /** @type {object} A schema that is within the budget as received. */
      const inputSchema = {
         type: 'object',
         properties: Object.fromEntries(
            ['alpha', 'beta', 'gamma'].map((key) => [
               key,
               {
                  type: 'string',
                  description: 'p'.repeat(150),
               },
            ]),
         ),
         required: ['alpha'],
      };
      /** @type {number} The bytes of the name, an empty description and the schema as received. */
      const base = definitionBytes('alpha', '', inputSchema);
      /** @type {string} A description that brings the received definition to 790 bytes. */
      const description = 'd'.repeat(790 - base);
      expect(definitionBytes('alpha', description, inputSchema)).toBe(790);
      const outcome = registry.register(script('alpha', { description, inputSchema }), noop);
      expect(outcome.ok).toBe(true);
      expect(lines).toEqual([
         expect.stringMatching(new RegExp(
            '^Wiretap \\| script registry warning for "alpha": listed definition is \\d+ bytes, ' +
               'over the 800-byte guideline$',
         )),
      ]);
      expect(registry.definitions()).toHaveLength(1);
   });

   it('never throws for a hostile definition or a throwing log', () => {
      const registry = createScriptRegistry({
         log: () => {
            throw new Error('log failed');
         },
      });
      const hostile = {
         get name() {
            throw new Error('boom');
         },
      };
      expect(() => registry.register(hostile, noop)).not.toThrow();
      expect(registry.register(hostile, noop).ok).toBe(false);
      expect(() => registry.register(undefined, undefined)).not.toThrow();
      expect(() => registry.register(script('alpha', { inputSchema: { toJSON: 1 } }), noop)).not.toThrow();
      expect(registry.definitions()).toEqual([]);
   });

   it('cleans the name in a log line so a name cannot forge a line', () => {
      const { registry, lines } = make();
      registry.register(script('bad\nname'), noop);
      registry.register(script(`bad${String.fromCharCode(0x2028)}name${String.fromCharCode(0x85)}x`), noop);
      expect(lines).toHaveLength(2);
      for (const line of lines) {
         expect(line).not.toMatch(CONTROL_PATTERN);
      }
   });

   it('bounds the log line even for an enormous name', () => {
      const { registry, lines } = make();
      registry.register(script('x'.repeat(100_000)), noop);
      expect(new TextEncoder().encode(lines[0]).length).toBeLessThan(512);
   });
});

describe('script registry: change notification', () => {
   it('notifies subscribers once per accepted script and never for a refusal', () => {
      const { registry } = make();
      const listener = vi.fn();
      registry.subscribe(listener);
      registry.register(script('alpha'), noop);
      expect(listener).toHaveBeenCalledTimes(1);
      registry.register(script('alpha'), noop);
      registry.register(script('bad name'), noop);
      registry.register(script('beta'), 'not a function');
      expect(listener).toHaveBeenCalledTimes(1);
      registry.register(script('gamma'), noop);
      expect(listener).toHaveBeenCalledTimes(2);
   });

   it('stops notifying a subscriber after its unsubscribe', () => {
      const { registry } = make();
      const listener = vi.fn();
      const unsubscribe = registry.subscribe(listener);
      unsubscribe();
      registry.register(script('alpha'), noop);
      expect(listener).not.toHaveBeenCalled();
   });

   it('keeps notifying the others when one subscriber throws, and still accepts the script', () => {
      const { registry, lines } = make();
      const after = vi.fn();
      registry.subscribe(() => {
         throw new Error('listener failed');
      });
      registry.subscribe(after);
      expect(registry.register(script('alpha'), noop).ok).toBe(true);
      expect(after).toHaveBeenCalledTimes(1);
      expect(lines.some((line) => line.includes('listener failed'))).toBe(true);
   });

   it('registers through the module-level registerScript on the shared registry', () => {
      const name = `shared_${Date.now()}`;
      const listener = vi.fn();
      const unsubscribe = scriptRegistry.subscribe(listener);
      try {
         expect(registerScript(script(name), noop).ok).toBe(true);
         expect(listener).toHaveBeenCalledTimes(1);
         expect(scriptRegistry.get(name)).toBeDefined();
      } finally {
         unsubscribe();
      }
   });
});

describe('ScriptError', () => {
   it('carries a code and a message', () => {
      const error = new ScriptError('SOME_CODE', 'something happened');
      expect(error).toBeInstanceOf(Error);
      expect(error.code).toBe('SOME_CODE');
      expect(error.message).toBe('something happened');
   });
});

/**
 * Build a valid argument schema so that `{name, description, inputSchema}` of a script named `padded_script` with a
 * 20-character description serializes to as close to, and never over, the given size.
 * @param {number} targetBytes - The wanted definition size in bytes.
 * @returns {object} The schema: string properties whose descriptions carry the padding.
 */
function bigSchema(targetBytes) {
   /** @type {object} The schema under construction. */
   const schema = {
      type: 'object',
      properties: {},
   };
   for (let index = 0; index < 64; index += 1) {
      /** @type {number} The longest description of the next property that keeps the definition within the target. */
      let fit = 0;
      for (let length = 1; length <= 240; length += 1) {
         const trial = structuredClone(schema);
         trial.properties[`p${index}`] = {
            type: 'string',
            description: 'd'.repeat(length),
         };
         if (definitionBytes('padded_script', 'd'.repeat(20), trial) <= targetBytes) {
            fit = length;
         }
      }
      if (fit === 0) {
         break;
      }
      schema.properties[`p${index}`] = {
         type: 'string',
         description: 'd'.repeat(fit),
      };
   }
   return schema;
}
