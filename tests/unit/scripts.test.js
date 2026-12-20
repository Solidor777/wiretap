// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { getBudget } from '../../shared/budgets.js';
import {
   DISPATCHER_TOOL_NAMES,
   RESERVED_SCRIPT_NAMES,
   SCRIPT_API_VERSION,
   SCRIPT_REQUIRES,
   SCRIPT_SOURCES,
   USER_INTERACTION_META_KEY,
   USER_INTERACTION_TOOLS,
   definitionBytes,
   parseRegistryPayload,
   validateScriptDefinition,
} from '../../shared/scripts.js';
import { script } from './scriptFixtures.js';

/**
 * Validate a definition as a shipped script and return the outcome.
 * @param {unknown} input - The candidate definition.
 * @returns {ReturnType<typeof validateScriptDefinition>} The outcome.
 */
function shipped(input) {
   return validateScriptDefinition(input, 'shipped');
}

/**
 * Build an object schema whose one property description is `extra` characters long, to size a definition exactly.
 * @param {number} extra - The description length.
 * @returns {object} The schema.
 */
function padded(extra) {
   return {
      type: 'object',
      properties: {
         a: {
            type: 'string',
            description: 'p'.repeat(extra),
         },
      },
   };
}

describe('script constants', () => {
   it('names the three sources, the three requirements and the api version', () => {
      expect(SCRIPT_SOURCES).toEqual([
         'shipped',
         'plugin',
         'agent',
      ]);
      expect(SCRIPT_REQUIRES).toEqual([
         'none',
         'api',
         'dom',
      ]);
      expect(SCRIPT_API_VERSION).toBe(1);
      expect(RESERVED_SCRIPT_NAMES).toEqual([
         'read_handle',
         'read_skill',
         'backup_documents',
         'list_backups',
         'restore_backup',
         'delete_backup',
         'save_script',
         'disable_script',
      ]);
   });
});

describe('validateScriptDefinition: accepted shipped scripts', () => {
   it('accepts a complete definition and returns a fresh copy of the known fields only', () => {
      const input = script('get_thing', {
         extra: 'ignored',
         gate: 'allowUserWrites',
         mutates: true,
      });
      const outcome = shipped(input);
      expect(outcome).toEqual({
         ok: true,
         warnings: [],
         definition: {
            name: 'get_thing',
            version: '1.0.0',
            description: input.description,
            inputSchema: input.inputSchema,
            result: { budgetBytes: 2000 },
            requires: 'api',
            mutates: true,
            gate: 'allowUserWrites',
         },
      });
      expect(outcome.definition).not.toBe(input);
      expect(outcome.definition.result).not.toBe(input.result);
      expect(outcome.definition).not.toHaveProperty('extra');
   });

   it('omits gate and moduleId when the definition declares none', () => {
      const { definition } = shipped(script('plain'));
      expect(definition).not.toHaveProperty('gate');
      expect(definition).not.toHaveProperty('moduleId');
   });

   it('accepts each requires value', () => {
      for (const requires of SCRIPT_REQUIRES) {
         expect(shipped(script('any_tool', { requires })).ok).toBe(true);
      }
   });

   it('accepts both values of mutates', () => {
      expect(shipped(script('reader', { mutates: false })).definition.mutates).toBe(false);
      expect(shipped(script('writer', { mutates: true })).definition.mutates).toBe(true);
   });

   it('accepts a name of exactly the core guideline with no warning', () => {
      const limit = getBudget('CORE_TOOL_NAME_MAX_CHARS').value;
      /** @type {ReturnType<typeof validateScriptDefinition>} The outcome at the guideline. */
      const outcome = shipped(script('a'.repeat(limit)));
      expect(outcome.ok).toBe(true);
      expect(outcome.warnings).toEqual([]);
   });

   it('accepts a shipped name of 33 to 50 characters with one name-length warning', () => {
      const guideline = getBudget('CORE_TOOL_NAME_MAX_CHARS').value;
      const max = getBudget('PLUGIN_TOOL_NAME_MAX_CHARS').value;
      for (const length of [
         guideline + 1,
         max,
      ]) {
         /** @type {ReturnType<typeof validateScriptDefinition>} The outcome for a name of this length. */
         const outcome = shipped(script('a'.repeat(length)));
         expect(outcome.ok).toBe(true);
         expect(outcome.definition.name).toBe('a'.repeat(length));
         expect(outcome.warnings).toEqual([
            `name is ${length} characters, over the ${guideline}-character guideline`,
         ]);
      }
   });

   it('refuses a shipped name over the plugin name maximum, naming that maximum', () => {
      const max = getBudget('PLUGIN_TOOL_NAME_MAX_CHARS').value;
      /** @type {ReturnType<typeof validateScriptDefinition>} The outcome one character past the maximum. */
      const refused = shipped(script('a'.repeat(max + 1)));
      expect(refused.ok).toBe(false);
      expect(refused.reason).toContain(`1 to ${max} characters`);
   });

   it('accepts a shipped description over 240 characters with one warning', () => {
      const limit = getBudget('DESCRIPTION_MAX_CHARS').value;
      const small = { inputSchema: { type: 'object' } };
      /** @type {ReturnType<typeof validateScriptDefinition>} The outcome one character past the guideline. */
      const out = shipped(script('d_tool', {
         ...small,
         description: 'd'.repeat(limit + 1),
      }));
      expect(out.ok).toBe(true);
      expect(out.warnings).toEqual(['description is 241 characters, over the 240-character guideline']);
   });

   it('warns, without refusing, when a description is over the target', () => {
      const target = getBudget('DESCRIPTION_TARGET_CHARS').value;
      const small = { inputSchema: { type: 'object' } };
      expect(shipped(script('d_tool', {
         ...small,
         description: 'd'.repeat(target),
      })).warnings).toEqual([]);
      const outcome = shipped(script('d_tool', {
         ...small,
         description: 'd'.repeat(target + 1),
      }));
      expect(outcome.ok).toBe(true);
      expect(outcome.warnings).toHaveLength(1);
      expect(outcome.warnings[0]).toContain(String(target));
   });

   it('accepts a shipped definition one byte over the definition guideline with no validator warning', () => {
      const limit = getBudget('DEFINITION_MAX_BYTES').value;
      const fixed = Buffer.byteLength(JSON.stringify({
         name: 'fat_tool',
         description: 'Synthetic.',
         inputSchema: padded(0),
      }));
      // The listed size is measured and warned about by the registries, not by the validator.
      /** @type {ReturnType<typeof validateScriptDefinition>} The outcome one byte past the guideline. */
      const over = shipped(script('fat_tool', {
         description: 'Synthetic.',
         inputSchema: padded(limit - fixed + 1),
      }));
      expect(over.ok).toBe(true);
      expect(over.warnings).toEqual([]);
   });

   it('accepts a shipped definition over the guideline in UTF-8 bytes, which definitionBytes counts', () => {
      const limit = getBudget('DEFINITION_MAX_BYTES').value;
      const wide = {
         type: 'object',
         properties: {
            a: {
               type: 'string',
               description: '€'.repeat(Math.ceil(limit / 3)),
            },
         },
      };
      // 3 bytes per character: under the limit in characters, over it in bytes.
      expect(definitionBytes('wide_tool', 'Synthetic.', wide)).toBeGreaterThan(limit);
      const outcome = shipped(script('wide_tool', { inputSchema: wide }));
      expect(outcome.ok).toBe(true);
      expect(outcome.warnings).toEqual([]);
   });
});

describe('validateScriptDefinition: version', () => {
   it.each([
      '0.0.1',
      '1.2.3',
      '10.20.30',
      '1.0.0-rc.1',
      '1.0.0+build.5',
      '1.0.0-beta.2+exp.sha.5114f85',
   ])('accepts %s', (version) => {
      expect(shipped(script('versioned', { version })).ok).toBe(true);
   });

   it.each([
      [
         'a missing version',
         undefined,
      ],
      [
         'a number',
         1,
      ],
      [
         'an empty string',
         '',
      ],
   ])('refuses %s', (_label, version) => {
      const input = script('versioned');
      if (version === undefined) {
         delete input.version;
      } else {
         input.version = version;
      }
      const outcome = shipped(input);
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('version');
   });

   it.each([
      '1.0',
      '1.0.0.0',
      'v1.0.0',
      '1.0.0 beta',
      '1.0.0\n',
   ])('accepts the shipped version %j with the semver warning', (version) => {
      /** @type {ReturnType<typeof validateScriptDefinition>} The outcome for that version. */
      const outcome = shipped(script('versioned', { version }));
      expect(outcome.ok).toBe(true);
      expect(outcome.definition.version).toBe(version);
      expect(outcome.warnings).toEqual(['version is not semver-like (MAJOR.MINOR.PATCH, for example 1.0.0)']);
   });

   it('accepts a shipped version one character over the budget with one warning', () => {
      const limit = getBudget('SCRIPT_VERSION_MAX_CHARS').value;
      const prefix = '1.0.0-';
      /** @type {string} A version of exactly the budget. */
      const atLimit = prefix + 'a'.repeat(limit - prefix.length);
      expect(shipped(script('versioned', { version: atLimit })).warnings).toEqual([]);
      /** @type {ReturnType<typeof validateScriptDefinition>} The outcome one character past the budget. */
      const over = shipped(script('versioned', { version: prefix + 'a'.repeat(limit - prefix.length + 1) }));
      expect(over.ok).toBe(true);
      expect(over.warnings).toEqual(['version is 33 characters, over the 32-character best practice']);
   });
});

describe('validateScriptDefinition: mutates and requires are never defaulted', () => {
   it('refuses a definition with no mutates', () => {
      const input = script('no_mutates');
      delete input.mutates;
      const outcome = shipped(input);
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('mutates');
   });

   it.each([
      'false',
      'true',
      0,
      1,
      null,
      [],
      {},
   ])('refuses mutates %j', (mutates) => {
      const outcome = shipped(script('bad_mutates', { mutates }));
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('mutates');
   });

   it('refuses a definition with no requires', () => {
      const input = script('no_requires');
      delete input.requires;
      const outcome = shipped(input);
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('requires');
   });

   it.each([
      'browser',
      'API',
      '',
      7,
      null,
   ])('refuses requires %j', (requires) => {
      const outcome = shipped(script('bad_requires', { requires }));
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('requires');
   });
});

describe('validateScriptDefinition: name', () => {
   it.each([
      [
         'an empty name',
         '',
      ],
      [
         'an uppercase name',
         'Mock',
      ],
      [
         'a name starting with a digit',
         '1mock',
      ],
      [
         'a name with a space',
         'mock tool',
      ],
      [
         'a name with a path separator',
         'mock/tool',
      ],
      [
         'a non-string name',
         5,
      ],
   ])('refuses %s', (_label, name) => {
      const outcome = shipped(script('placeholder', { name }));
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('name');
   });

   it.each([
      'read_handle',
      '__proto__',
      'constructor',
      'toString',
      'hasOwnProperty',
   ])('refuses the reserved or inherited name %s', (name) => {
      const outcome = shipped(script('placeholder', { name }));
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('name');
   });

   it.each([
      'list_scripts',
      'describe_script',
      'run_script',
      'run_change_script',
   ])('refuses the dispatcher tool name %s on the shipped and the agent route as reserved', (name) => {
      expect(DISPATCHER_TOOL_NAMES).toContain(name);
      expect(shipped(script('placeholder', { name }))).toEqual({
         ok: false,
         reason: 'name is reserved',
      });
      expect(validateScriptDefinition(script(name), 'agent')).toEqual({
         ok: false,
         reason: 'name is reserved',
      });
   });

   it('does not reserve the names of the shipped write scripts', () => {
      expect(shipped(script('create_documents')).ok).toBe(true);
   });

   it.each([
      'my-mod__echo',
      'agent__saved',
      'a__',
   ])('refuses the shipped name %s, which holds the plugin and agent separator', (name) => {
      expect(shipped(script('placeholder', { name }))).toEqual({
         ok: false,
         reason: 'a shipped tool name may not contain "__"; that form is <moduleId>__<tool> for plugin tools',
      });
   });

   it('leaves "__" names to the plugin and agent rules on their routes', () => {
      expect(validateScriptDefinition(script('my-mod__echo', { moduleId: 'my-mod' }), 'plugin').ok).toBe(true);
      expect(validateScriptDefinition(script('agent__saved'), 'agent').ok).toBe(true);
   });
});

describe('validateScriptDefinition: result budget', () => {
   it('accepts 1 and the per-call maximum and refuses a budget that is not a positive integer', () => {
      const max = getBudget('RESULT_HARD_CAP_MAX_BYTES').value;
      expect(shipped(script('budgeted', { result: { budgetBytes: 1 } })).ok).toBe(true);
      expect(shipped(script('budgeted', { result: { budgetBytes: max } })).ok).toBe(true);
      for (const budgetBytes of [
         0,
         1.5,
         '256',
         null,
         undefined,
      ]) {
         const outcome = shipped(script('budgeted', { result: { budgetBytes } }));
         expect(outcome.ok).toBe(false);
         expect(outcome.reason).toContain('budgetBytes');
      }
   });

   it('clamps a shipped result.budgetBytes of 20000 to 16000 with a warning', () => {
      /** @type {ReturnType<typeof validateScriptDefinition>} The outcome past the hard cap. */
      const outcome = shipped(script('budgeted', { result: { budgetBytes: 20000 } }));
      expect(outcome.ok).toBe(true);
      expect(outcome.definition.result).toEqual({ budgetBytes: 16000 });
      expect(outcome.warnings).toEqual([
         'result.budgetBytes is 20000, over the 16000-byte result cap; the cap applies',
      ]);
   });

   it.each([
      undefined,
      null,
      'x',
      [],
   ])('refuses a result of %j', (result) => {
      const input = script('budgeted');
      if (result === undefined) {
         delete input.result;
      } else {
         input.result = result;
      }
      const outcome = shipped(input);
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('result');
   });
});

describe('validateScriptDefinition: gate and module id', () => {
   it('accepts a registered gate on a shipped script', () => {
      expect(shipped(script('gated', { gate: 'allowMacroExecution' })).definition.gate).toBe('allowMacroExecution');
   });

   it.each([
      'notAGate',
      'toString',
      5,
      null,
      'allowedPluginModules',
   ])('refuses the gate %j', (gate) => {
      const outcome = shipped(script('gated', { gate }));
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('gate');
   });

   it.each([
      'allowDelete',
      'allowReplace',
      'allowCompendiumWrites',
   ])('refuses a plugin tool that declares the removed gate %s', (gate) => {
      const outcome = validateScriptDefinition(script('my-mod__echo', {
         moduleId: 'my-mod',
         gate,
      }), 'plugin');
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toBe('gate must be a registered risk gate other than allowedPluginModules');
   });

   it('refuses a moduleId on a shipped script', () => {
      const outcome = shipped(script('gated', { moduleId: 'some-module' }));
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('moduleId');
   });
});

describe('validateScriptDefinition: untrusted input', () => {
   it.each([
      undefined,
      null,
      'x',
      7,
      [],
   ])('refuses %j as a definition', (input) => {
      expect(shipped(input)).toEqual({
         ok: false,
         reason: 'the definition is not an object',
      });
   });

   it('refuses a schema that is not an object', () => {
      for (const inputSchema of [
         null,
         'x',
         [],
         undefined,
      ]) {
         const outcome = shipped(script('schema_tool', { inputSchema }));
         expect(outcome.ok).toBe(false);
         expect(outcome.reason).toContain('inputSchema');
      }
   });

   it('reads own properties only', () => {
      const inherited = Object.create(script('inherited'));
      const outcome = shipped(inherited);
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('name');
   });

   it('refuses control characters in the description', () => {
      for (const description of [
         'a\nb',
         'a\u0000b',
         'a b',
         'a\u007fb',
      ]) {
         const outcome = shipped(script('ctl_tool', { description }));
         expect(outcome.ok).toBe(false);
         expect(outcome.reason).toContain('description');
      }
   });

   it('refuses an empty description', () => {
      expect(shipped(script('empty_desc', { description: '' })).ok).toBe(false);
   });

   it('refuses a schema that cannot be serialized instead of throwing', () => {
      const cyclic = { type: 'object' };
      cyclic.self = cyclic;
      const outcome = shipped(script('cyclic', { inputSchema: cyclic }));
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toContain('inputSchema');
   });

   it('refuses a throwing property getter instead of throwing', () => {
      const hostile = script('hostile');
      Object.defineProperty(hostile, 'description', {
         enumerable: true,
         get() {
            throw new Error('boom');
         },
      });
      expect(shipped(hostile).ok).toBe(false);
   });
});

describe('validateScriptDefinition: source', () => {
   it('refuses an unknown source', () => {
      for (const source of [
         'other',
         undefined,
         'constructor',
         7,
      ]) {
         const outcome = validateScriptDefinition(script('any_tool'), source);
         expect(outcome.ok).toBe(false);
         expect(outcome.reason).toContain('source');
      }
   });

   it('validates an agent script by the agent rules and accepts it', () => {
      /** @type {ReturnType<typeof validateScriptDefinition>} The outcome for a valid agent definition. */
      const outcome = validateScriptDefinition(script('agent__saved'), 'agent');
      expect(outcome.ok).toBe(true);
      expect(outcome.definition).toEqual(script('agent__saved'));
      expect(validateScriptDefinition(script('saved'), 'agent').reason).toBe('name must be agent__<name>');
      expect(validateScriptDefinition(script('agent__saved', { moduleId: 'my-module' }), 'agent').reason)
         .toBe('moduleId is only allowed on a plugin script');
      // 50 and 51 characters: the longest agent name and one past it.
      expect(validateScriptDefinition(script('agent__' + 'a'.repeat(43)), 'agent').ok).toBe(true);
      expect(validateScriptDefinition(script('agent__' + 'a'.repeat(44)), 'agent').ok).toBe(false);
   });

   it('accepts an agent definition past the best practices with the same warnings as a shipped one', () => {
      /** @type {object} Overrides past the version, description and result budget best practices. */
      const past = {
         version: '1.0',
         description: 'd'.repeat(241),
         result: { budgetBytes: 20000 },
      };
      /** @type {ReturnType<typeof validateScriptDefinition>} The agent outcome. */
      const outcome = validateScriptDefinition(script('agent__saved', past), 'agent');
      expect(outcome.ok).toBe(true);
      expect(outcome.definition.result).toEqual({ budgetBytes: 16000 });
      expect(outcome.warnings).toEqual([
         'version is not semver-like (MAJOR.MINOR.PATCH, for example 1.0.0)',
         'description is 241 characters, over the 240-character guideline',
         'result.budgetBytes is 20000, over the 16000-byte result cap; the cap applies',
      ]);
      expect(validateScriptDefinition(script('saved', past), 'shipped').warnings).toEqual(outcome.warnings);
   });

   it('normalizes an agent definition like a shipped one, keeping only the known fields', () => {
      /** @type {ReturnType<typeof validateScriptDefinition>} The outcome for a definition with an unknown field. */
      const outcome = validateScriptDefinition(script('agent__saved', {
         gate: 'allowUserWrites',
         extra: 'dropped',
      }), 'agent');
      expect(outcome.definition).toEqual(script('agent__saved', { gate: 'allowUserWrites' }));
   });
});

describe('validateScriptDefinition: plugin route', () => {
   /**
    * Validate a definition owned by `my-module` as a plugin script.
    * @param {string} name - The tool name the script registers as.
    * @param {object} [overrides] - Fields replacing the defaults.
    * @returns {ReturnType<typeof validateScriptDefinition>} The outcome.
    */
   const plugin = (name, overrides = {}) => validateScriptDefinition(
      script(name, {
         moduleId: 'my-module',
         ...overrides,
      }),
      'plugin',
   );

   it('accepts a valid plugin script and keeps its moduleId', () => {
      const outcome = plugin('my-module__tool');
      expect(outcome.ok).toBe(true);
      expect(outcome.definition.moduleId).toBe('my-module');
      expect(outcome.definition.name).toBe('my-module__tool');
      expect(outcome.warnings).toEqual([]);
   });

   it('accepts a plugin name of 50 characters and refuses 51 with the prefix explained', () => {
      expect(plugin(`my-module__${'a'.repeat(39)}`).ok).toBe(true); // 50 characters
      expect(plugin(`my-module__${'a'.repeat(40)}`).reason).toBe( // 51 characters
         'name is 51 characters; Claude Code lists it as mcp__wiretap__<name> and the API accepts at most 64, so ' +
            '<moduleId>__<tool> may be at most 50 characters',
      );
   });

   it('warns for a description over 240 characters with the 240 line only, for a plugin and a shipped script', () => {
      expect(plugin('my-module__tool', { description: 'd'.repeat(300) }).warnings).toEqual([
         'description is 300 characters, over the 240-character guideline',
      ]);
      expect(validateScriptDefinition(script('tool', { description: 'd'.repeat(300) }), 'shipped').warnings).toEqual([
         'description is 300 characters, over the 240-character guideline',
      ]);
   });

   it('keeps the 160-character target warning for both sources', () => {
      expect(plugin('my-module__tool', { description: 'd'.repeat(200) }).warnings).toEqual([
         'description is 200 characters, over the 160-character target',
      ]);
   });

   it('clamps a result budget over the hard cap to the cap with a warning, for a plugin and a shipped script', () => {
      const outcome = plugin('my-module__tool', { result: { budgetBytes: 50000 } });
      expect(outcome.definition.result).toEqual({ budgetBytes: 16000 });
      expect(outcome.warnings).toEqual([
         'result.budgetBytes is 50000, over the 16000-byte result cap; the cap applies',
      ]);
      /** @type {ReturnType<typeof validateScriptDefinition>} The shipped outcome for the same budget. */
      const shippedOutcome = validateScriptDefinition(script('tool', { result: { budgetBytes: 50000 } }), 'shipped');
      expect(shippedOutcome.definition.result).toEqual({ budgetBytes: 16000 });
      expect(shippedOutcome.warnings).toEqual(outcome.warnings);
   });

   it('warns once for a version over 32 characters and not at 32, for a plugin and a shipped script', () => {
      /** @type {string} A valid version of exactly 32 characters. */
      const atLimit = `1.0.0-${'a'.repeat(26)}`;
      /** @type {string} A valid version of 33 characters. */
      const overLimit = `${atLimit}b`;
      expect(plugin('my-module__tool', { version: atLimit }).warnings).toEqual([]);
      /** @type {ReturnType<typeof validateScriptDefinition>} The outcome past the best practice. */
      const outcome = plugin('my-module__tool', { version: overLimit });
      expect(outcome.ok).toBe(true);
      expect(outcome.definition.version).toBe(overLimit);
      expect(outcome.warnings).toEqual([
         'version is 33 characters, over the 32-character best practice',
      ]);
      expect(validateScriptDefinition(script('tool', { version: overLimit }), 'shipped').warnings).toEqual([
         'version is 33 characters, over the 32-character best practice',
      ]);
   });

   it.each([
      '1.0',
      'v1.0.0',
      '2026.11.24.1',
   ])('registers the version %s with one warning, for a plugin and a shipped script', (version) => {
      /** @type {ReturnType<typeof validateScriptDefinition>} The plugin outcome. */
      const outcome = plugin('my-module__tool', { version });
      expect(outcome.ok).toBe(true);
      expect(outcome.definition.version).toBe(version);
      expect(outcome.warnings).toEqual([
         'version is not semver-like (MAJOR.MINOR.PATCH, for example 1.0.0)',
      ]);
      expect(validateScriptDefinition(script('tool', { version }), 'shipped').warnings).toEqual([
         'version is not semver-like (MAJOR.MINOR.PATCH, for example 1.0.0)',
      ]);
   });

   it('warns for the length and the form of a long plugin version that is not semver-like', () => {
      expect(plugin('my-module__tool', { version: `v${'1'.repeat(40)}` }).warnings).toEqual([
         'version is 41 characters, over the 32-character best practice',
         'version is not semver-like (MAJOR.MINOR.PATCH, for example 1.0.0)',
      ]);
   });

   it.each([
      [
         'a missing version',
         undefined,
      ],
      [
         'a number',
         1,
      ],
      [
         'an empty string',
         '',
      ],
   ])('refuses a plugin with %s', (_label, version) => {
      /** @type {Record<string, unknown>} A plugin definition with that version. */
      const input = script('my-module__tool', { moduleId: 'my-module' });
      if (version === undefined) {
         delete input.version;
      } else {
         input.version = version;
      }
      expect(validateScriptDefinition(input, 'plugin').reason).toBe('version must be a non-empty string');
   });

   /** @type {string[]} Five text argument names, one past the four-name best practice. */
   const FIVE_NAMES = [
      'a',
      'b',
      'c',
      'd',
      'e',
   ];

   /** @type {object} An argument schema declaring each of `FIVE_NAMES` as a text property. */
   const fiveTexts = {
      type: 'object',
      properties: Object.fromEntries(FIVE_NAMES.map((key) => [
         key,
         { type: 'string' },
      ])),
   };

   it('warns once for more than four handleArgs names and not at four, for a plugin and a shipped script', () => {
      expect(plugin('my-module__tool', {
         inputSchema: fiveTexts,
         handleArgs: FIVE_NAMES.slice(0, 4),
      }).warnings).toEqual([]);
      /** @type {ReturnType<typeof validateScriptDefinition>} The outcome past the best practice. */
      const outcome = plugin('my-module__tool', {
         inputSchema: fiveTexts,
         handleArgs: FIVE_NAMES,
      });
      expect(outcome.ok).toBe(true);
      expect(outcome.definition.handleArgs).toEqual(FIVE_NAMES);
      expect(outcome.warnings).toEqual([
         'handleArgs lists 5 names, over the 4-name best practice',
      ]);
      expect(validateScriptDefinition(script('tool', {
         inputSchema: fiveTexts,
         handleArgs: FIVE_NAMES,
      }), 'shipped').warnings).toEqual([
         'handleArgs lists 5 names, over the 4-name best practice',
      ]);
   });

   it('refuses an empty, repeated or undeclared plugin handleArgs list whatever its length', () => {
      for (const handleArgs of [
         [],
         [
            ...FIVE_NAMES.slice(0, 4),
            'a',
         ],
         [
            ...FIVE_NAMES.slice(0, 4),
            'nope',
         ],
      ]) {
         expect(plugin('my-module__tool', {
            inputSchema: fiveTexts,
            handleArgs,
         }).ok, JSON.stringify(handleArgs)).toBe(false);
      }
   });

   it('does not refuse or warn in the validator for a definition over 800 raw bytes, plugin or shipped', () => {
      const inputSchema = {
         type: 'object',
         properties: Object.fromEntries(Array.from({ length: 20 }, (_, index) => [
            `p${index}`,
            {
               type: 'string',
               description: 'd'.repeat(60),
            },
         ])),
      };
      expect(plugin('my-module__tool', { inputSchema }).warnings).toEqual([]);
      /** @type {ReturnType<typeof validateScriptDefinition>} The shipped outcome for the same schema. */
      const shippedOutcome = validateScriptDefinition(script('tool', { inputSchema }), 'shipped');
      expect(shippedOutcome.ok).toBe(true);
      expect(shippedOutcome.warnings).toEqual([]);
   });

   it('names what to change when a plugin moduleId is not a module id', () => {
      /** @type {string} The refusal every invalid module id gets. */
      const reason = 'moduleId must be your module\'s id from module.json: one or more of A-Z, a-z, 0-9, _ and - '
         + '(no dots or spaces)';
      expect(plugin('my.module__tool', { moduleId: 'my.module' }).reason).toBe(reason);
      expect(plugin('my module__tool', { moduleId: 'my module' }).reason).toBe(reason);
      expect(plugin('__tool', { moduleId: '' }).reason).toBe(reason);
      expect(plugin('my-module__tool', { moduleId: undefined }).reason).toBe(reason);
   });

   it('accepts every module id Foundry accepts: capitals, a leading _ and a leading -', () => {
      for (const moduleId of [
         'MyMod',
         '_lead',
         '-lead',
      ]) {
         /** @type {ReturnType<typeof validateScriptDefinition>} The outcome for a tool of this module. */
         const outcome = plugin(`${moduleId}__Tool-1`, { moduleId });
         expect(outcome.ok, moduleId).toBe(true);
         expect(outcome.definition.moduleId).toBe(moduleId);
         expect(outcome.definition.name).toBe(`${moduleId}__Tool-1`);
      }
   });

   it('matches the module prefix exactly, so a name of another case is refused', () => {
      expect(plugin('mymod__tool', { moduleId: 'MyMod' }).reason).toBe(
         'name must be <moduleId>__<tool>, where <tool> uses only A-Z, a-z, 0-9, _ and -',
      );
   });

   it('bounds a long module id by the 50-character name limit', () => {
      /** @type {string} A module id of 65 characters, which Foundry accepts. */
      const moduleId = 'm'.repeat(65);
      expect(plugin(`${moduleId}__tool`, { moduleId }).reason).toMatch(/^name is 71 characters;/);
   });

   it('refuses a plugin name that starts with the agent__ prefix of saved scripts', () => {
      for (const name of [
         'agent__tool',
         'agent__agent__tool',
      ]) {
         expect(plugin(name, { moduleId: 'agent' }).reason, name).toBe(
            'name starts with "agent__", which is reserved for agent-saved scripts',
         );
      }
      expect(plugin('Agent__tool', { moduleId: 'Agent' }).ok).toBe(true);
      expect(plugin('agents__tool', { moduleId: 'agents' }).ok).toBe(true);
   });

   it('names the <moduleId>__<tool> form when a plugin name breaks it', () => {
      for (const name of [
         'other__tool',
         'my-module__',
         'my-module__a.b',
         'my-module__a b',
      ]) {
         expect(plugin(name).reason, name).toBe(
            'name must be <moduleId>__<tool>, where <tool> uses only A-Z, a-z, 0-9, _ and -',
         );
      }
   });

   it.each([
      { version: undefined },
      { version: '' },
      { description: '' },
      { description: 'a\nb' },
      { inputSchema: 'x' },
      { result: undefined },
      { result: { budgetBytes: 0 } },
      { result: { budgetBytes: 1.5 } },
      { requires: 'everywhere' },
      { mutates: undefined },
      { mutates: 'no' },
      { gate: 'allowedPluginModules' },
      { gate: 'noSuchGate' },
      { handleArgs: ['missing'] },
      { strictNested: false },
      { requiresUserInteraction: false },
   ])('refuses each needed-to-work rule for both sources: %j', (overrides) => {
      expect(validateScriptDefinition(script('tool', overrides), 'shipped').ok).toBe(false);
      expect(plugin('my-module__tool', overrides).ok).toBe(false);
   });
});

describe('parseRegistryPayload', () => {
   it('returns the scripts and skills of a payload with the current api version', () => {
      const scripts = [script('one')];
      /** @type {object[]} One raw skill entry; the parser does not judge it. */
      const skills = [{ name: 'wiretap' }];
      expect(parseRegistryPayload({
         apiVersion: SCRIPT_API_VERSION,
         scripts,
         skills,
      })).toEqual({
         ok: true,
         scripts,
         skills,
      });
   });

   it('accepts an empty script list and an empty skill list', () => {
      expect(parseRegistryPayload({
         apiVersion: 1,
         scripts: [],
         skills: [],
      })).toEqual({
         ok: true,
         scripts: [],
         skills: [],
      });
   });

   it('refuses a payload without a skills array', () => {
      expect(parseRegistryPayload({
         apiVersion: 1,
         scripts: [],
      })).toEqual({
         ok: false,
         reason: 'skills must be an array of skill entries',
      });
   });

   it('names the whole payload shape when the payload is not an object', () => {
      expect(parseRegistryPayload([script('one')])).toEqual({
         ok: false,
         reason: `the registry payload must be an object { apiVersion: ${SCRIPT_API_VERSION}, scripts: [...], `
            + 'skills: [...] }',
      });
   });

   it.each([
      [
         'undefined',
         undefined,
      ],
      [
         'null',
         null,
      ],
      [
         'a string',
         'x',
      ],
      [
         'a number',
         5,
      ],
      [
         'a plain array of definitions',
         [script('one')],
      ],
      [
         'an object with the old tools key',
         { tools: [script('one')] },
      ],
      [
         'no api version',
         { scripts: [] },
      ],
      [
         'a string api version',
         {
            apiVersion: '1',
            scripts: [],
         },
      ],
      [
         'another api version',
         {
            apiVersion: SCRIPT_API_VERSION + 1,
            scripts: [],
         },
      ],
      [
         'scripts that is not an array',
         {
            apiVersion: SCRIPT_API_VERSION,
            scripts: {},
         },
      ],
      [
         'no scripts',
         {
            apiVersion: SCRIPT_API_VERSION,
            skills: [],
         },
      ],
      [
         'skills that is not an array',
         {
            apiVersion: SCRIPT_API_VERSION,
            scripts: [],
            skills: {},
         },
      ],
   ])('refuses %s', (_label, payload) => {
      const outcome = parseRegistryPayload(payload);
      expect(outcome.ok).toBe(false);
      expect(typeof outcome.reason).toBe('string');
   });

   it('reads own properties only', () => {
      const inherited = Object.create({
         apiVersion: SCRIPT_API_VERSION,
         scripts: [],
         skills: [],
      });
      expect(parseRegistryPayload(inherited).ok).toBe(false);
      /** @type {object} A payload whose skills list is inherited, not own. */
      const inheritedSkills = Object.assign(Object.create({ skills: [] }), {
         apiVersion: SCRIPT_API_VERSION,
         scripts: [],
      });
      expect(parseRegistryPayload(inheritedSkills).ok).toBe(false);
   });

   it('names apiVersion in the reason for a wrong version', () => {
      const outcome = parseRegistryPayload({
         apiVersion: 99,
         scripts: [],
      });
      expect(outcome.reason).toContain('apiVersion');
   });
});

describe('validateScriptDefinition: handleArgs', () => {
   /**
    * A valid definition that takes a text and a list of texts.
    * @param {unknown} handleArgs - The `handleArgs` to try.
    * @returns {object} The definition.
    */
   function withHandleArgs(handleArgs) {
      return {
         name: 'mock_tool',
         version: '1.0.0',
         description: 'A synthetic tool.',
         inputSchema: {
            type: 'object',
            properties: {
               text: { type: 'string' },
               count: { type: 'integer' },
               texts: {
                  type: 'array',
                  maxItems: 5,
                  items: { type: 'string' },
               },
               numbers: {
                  type: 'array',
                  maxItems: 5,
                  items: { type: 'integer' },
               },
            },
         },
         result: { budgetBytes: 1000 },
         requires: 'api',
         mutates: false,
         handleArgs,
      };
   }

   it('keeps the names of text and text-list properties', () => {
      const outcome = validateScriptDefinition(withHandleArgs([
         'text',
         'texts',
      ]), 'shipped');
      expect(outcome.ok, outcome.reason).toBe(true);
      expect(outcome.definition.handleArgs).toEqual([
         'text',
         'texts',
      ]);
   });

   it('leaves the field out when the definition has none', () => {
      const outcome = validateScriptDefinition(withHandleArgs(undefined), 'shipped');
      expect(outcome.ok).toBe(true);
      expect(outcome.definition).not.toHaveProperty('handleArgs');
   });

   it.each([
      ['not a list', 'text'],
      ['an unknown property', ['nope']],
      ['a number property', ['count']],
      ['a list of numbers', ['numbers']],
      ['a duplicate', ['text', 'text']],
      ['a name that is not text', [1]],
      ['more than four names', ['a', 'b', 'c', 'd', 'e']],
      ['an empty list', []],
      ['an inherited name', ['constructor']],
   ])('refuses %s', (label, handleArgs) => {
      const outcome = validateScriptDefinition(withHandleArgs(handleArgs), 'shipped');
      expect(outcome.ok, label).toBe(false);
      expect(outcome.reason).toMatch(/handleArgs/);
   });
});

describe('validateScriptDefinition: destructive', () => {
   it('accepts destructive: false on a mutating script and keeps it in the normalized copy', () => {
      const result = shipped(script('x', {
         mutates: true,
         destructive: false,
      }));
      expect(result.ok).toBe(true);
      expect(result.definition.destructive).toBe(false);
   });

   it.each([
      true,
      'false',
      0,
      null,
   ])('refuses destructive %j', (value) => {
      const result = shipped(script('x', {
         mutates: true,
         destructive: value,
      }));
      expect(result).toMatchObject({
         ok: false,
         reason: 'destructive may only be false',
      });
   });

   it('refuses destructive: false on a script that does not mutate', () => {
      const result = shipped(script('x', {
         mutates: false,
         destructive: false,
      }));
      expect(result).toMatchObject({
         ok: false,
         reason: 'destructive: false needs mutates: true',
      });
   });

   it('leaves destructive out of the normalized copy when the definition has none', () => {
      expect(Object.hasOwn(shipped(script('x', { mutates: true })).definition, 'destructive')).toBe(false);
   });
});

describe('validateScriptDefinition: requiresUserInteraction', () => {
   it('keeps requiresUserInteraction: true in the normalized definition and omits it otherwise', () => {
      const flagged = shipped(script('x', { requiresUserInteraction: true }));
      expect(flagged.ok).toBe(true);
      expect(flagged.definition.requiresUserInteraction).toBe(true);
      const plain = shipped(script('x'));
      expect(plain.ok).toBe(true);
      expect(Object.hasOwn(plain.definition, 'requiresUserInteraction')).toBe(false);
   });

   it.each([
      false,
      'true',
      1,
      null,
      {},
   ])('refuses requiresUserInteraction %j', (value) => {
      const outcome = shipped(script('x', { requiresUserInteraction: value }));
      expect(outcome.ok).toBe(false);
      expect(outcome.reason).toBe('requiresUserInteraction may only be true');
   });

   it('accepts a definition over the size guideline with or without the flag, with the same warnings', () => {
      const limit = getBudget('DEFINITION_MAX_BYTES').value;
      const fixed = Buffer.byteLength(JSON.stringify({
         name: 'fat_tool',
         description: 'Synthetic.',
         inputSchema: padded(0),
      }));
      const schema = padded(limit - 1 - fixed);
      expect(definitionBytes('fat_tool', 'Synthetic.', schema)).toBe(limit - 1);
      const plain = script('fat_tool', {
         description: 'Synthetic.',
         inputSchema: schema,
      });
      const flagged = {
         ...plain,
         requiresUserInteraction: true,
      };
      expect(shipped(flagged).ok).toBe(true);
      /** @type {object} The argument schema that puts the listed definition one byte over the limit. */
      const overSchema = padded(limit + 1 - fixed);
      const overPlain = shipped(script('fat_tool', {
         description: 'Synthetic.',
         inputSchema: overSchema,
      }));
      const overFlagged = shipped(script('fat_tool', {
         description: 'Synthetic.',
         inputSchema: overSchema,
         requiresUserInteraction: true,
      }));
      expect(overPlain.ok).toBe(true);
      expect(overFlagged.ok).toBe(true);
      expect(overFlagged.warnings).toEqual(overPlain.warnings);
      expect(overFlagged.definition.requiresUserInteraction).toBe(true);
   });

   it('exports the meta key and the forced tool names', () => {
      expect(USER_INTERACTION_META_KEY).toBe('anthropic/requiresUserInteraction');
      expect(USER_INTERACTION_TOOLS).toEqual(['delete_pack']);
      expect(Object.isFrozen(USER_INTERACTION_TOOLS)).toBe(true);
   });

   it.each([
      [
         'plugin',
         { moduleId: 'my-module' },
         'name must be <moduleId>__<tool>, where <tool> uses only A-Z, a-z, 0-9, _ and -',
      ],
      [
         'agent',
         {},
         'name must be agent__<name>',
      ],
   ])('refuses a %s definition named delete_pack whatever flag it carries', (source, owner, reason) => {
      for (const flag of [
         { requiresUserInteraction: true },
         {},
      ]) {
         const outcome = validateScriptDefinition(script('delete_pack', {
            ...owner,
            ...flag,
         }), source);
         expect(outcome.ok).toBe(false);
         expect(outcome.reason).toBe(reason);
      }
   });
});
