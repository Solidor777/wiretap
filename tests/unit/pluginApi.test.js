import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SCRIPT_API_VERSION } from '$shared/scripts.js';
import { createScriptRegistry } from '~/bridge/scripts/registry.js';
import { createPluginApi } from '~/bridge/pluginApi.js';
import { createSkillRegistry } from '~/bridge/skillRegistry.js';
import { skillText } from './scriptFixtures.js';

/** @type {string[]} The registry's log lines. */
let lines;

/** @type {Set<string>} The ids of the modules active in the test world. */
let active;

/** @type {ReturnType<typeof createScriptRegistry>} The registry the API registers on. */
let registry;

/** @type {ReturnType<typeof createSkillRegistry>} The skill registry the API registers skills on. */
let skills;

/** @type {boolean} Whether the test client is a GM's. */
let gm;

/** @type {string[]} The paths the fake module reader was asked for, in call order. */
let reads;

/** @type {(path: string) => Promise<string>} The module reader the API is built with. */
let readText;

/** @type {ReturnType<typeof createPluginApi>} The API under test. */
let api;

/**
 * Build a valid plugin skill input with the given fields replaced.
 * @param {Record<string, unknown>} [overrides] - The fields to set or replace.
 * @returns {Record<string, unknown>} A fresh input.
 */
function skillInput(overrides = {}) {
   return {
      moduleId: 'my-mod',
      name: 'guide',
      files: ['skills/guide/SKILL.md'],
      ...overrides,
   };
}

/**
 * Build a valid plugin tool input with the given fields replaced.
 * @param {Record<string, unknown>} [overrides] - The fields to set or replace.
 * @returns {Record<string, unknown>} A fresh input.
 */
function tool(overrides = {}) {
   return {
      moduleId: 'my-mod',
      name: 'echo',
      version: '1.0.0',
      description: 'Echo a text.',
      inputSchema: {
         type: 'object',
         properties: {
            text: {
               type: 'string',
            },
         },
      },
      handler: () => null,
      mutates: false,
      requires: 'api',
      ...overrides,
   };
}

beforeEach(() => {
   lines = [];
   active = new Set([
      'my-mod',
      'foo',
      'foo__bar',
   ]);
   registry = createScriptRegistry({ log: (line) => lines.push(line) });
   skills = createSkillRegistry({ log: (line) => lines.push(line) });
   gm = true;
   reads = [];
   readText = async (path) => {
      reads.push(path);
      return path.endsWith('/SKILL.md') ? skillText('guide') : `text of ${path}`;
   };
   api = createPluginApi({
      registry,
      skills,
      isModuleActive: (id) => active.has(id),
      isGM: () => gm,
      readText: (path) => readText(path),
   });
});

describe('plugin API', () => {
   it('exposes the script API version on a frozen object', () => {
      expect(api.apiVersion).toBe(SCRIPT_API_VERSION);
      expect(api.apiVersion).toBe(1);
      expect(Object.isFrozen(api)).toBe(true);
   });

   it('registers <moduleId>__<name> as a plugin script and fills the 2000-byte result default', () => {
      expect(api.registerTool(tool())).toEqual({
         ok: true,
         name: 'my-mod__echo',
      });
      const { definition } = registry.get('my-mod__echo');
      expect(definition.result).toEqual({ budgetBytes: 2000 });
      expect(definition.moduleId).toBe('my-mod');
   });

   it('keeps a declared result budget and passes the optional fields through', () => {
      api.registerTool(
         tool({
            result: { budgetBytes: 500 },
            gate: 'allowUserWrites',
            strictNested: true,
            requiresUserInteraction: true,
            handleArgs: ['text'],
         }),
      );
      expect(registry.get('my-mod__echo').definition).toMatchObject({
         result: { budgetBytes: 500 },
         gate: 'allowUserWrites',
         strictNested: true,
         requiresUserInteraction: true,
         handleArgs: ['text'],
      });
   });

   it('copies destructive: false from the input', () => {
      expect(api.registerTool(tool({
         mutates: true,
         destructive: false,
      })).ok).toBe(true);
      expect(registry.get('my-mod__echo').definition).toMatchObject({ destructive: false });
   });

   it('refuses destructive: true with the validator\'s reason', () => {
      expect(api.registerTool(tool({
         mutates: true,
         destructive: true,
      }))).toEqual({
         ok: false,
         reason: 'destructive may only be false',
      });
      expect(registry.get('my-mod__echo')).toBeUndefined();
   });

   it('refuses a module that is not active in this world', () => {
      expect(api.registerTool(tool({ moduleId: 'sleeper' }))).toEqual({
         ok: false,
         reason: 'moduleId "sleeper" is not an active module in this world: pass your own module\'s id and enable ' +
            'the module',
      });
      expect(lines.join('\n')).toContain('sleeper');
   });

   it('refuses a malformed module id with the validator\'s message', () => {
      expect(api.registerTool(tool({ moduleId: 'My.Mod' })).reason).toBe(
         'moduleId must be your module\'s id from module.json: one or more of A-Z, a-z, 0-9, _ and - (no dots or ' +
            'spaces)',
      );
   });

   it('refuses a bad short name with a short-name reason and registers nothing', () => {
      /** @type {string} The reason every bad short name gets. */
      const reason = 'name is your tool\'s short name: one or more of A-Z, a-z, 0-9, _ and -; Wiretap adds ' +
         '"my-mod__" itself';
      for (const name of [
         'my tool',
         'my.tool',
         '',
         undefined,
         42,
      ]) {
         expect(api.registerTool(tool({ name }))).toEqual({
            ok: false,
            reason,
         });
      }
      expect(registry.definitions()).toEqual([]);
      expect(lines.join('\n')).toContain(reason);
   });

   it('refuses a short name that already carries the module id prefix and registers nothing', () => {
      expect(api.registerTool(tool({ name: 'my-mod__echo' }))).toEqual({
         ok: false,
         reason: 'name already starts with "my-mod__"; pass only the short name, Wiretap adds the prefix',
      });
      expect(registry.get('my-mod__my-mod__echo')).toBeUndefined();
      expect(registry.get('my-mod__echo')).toBeUndefined();
      expect(registry.definitions()).toEqual([]);
   });

   it('refuses a tool of the module agent, whose full name takes the prefix of saved scripts', () => {
      active.add('agent');
      expect(api.registerTool(tool({ moduleId: 'agent' }))).toEqual({
         ok: false,
         reason: 'name starts with "agent__", which is reserved for agent-saved scripts',
      });
      expect(registry.get('agent__echo')).toBeUndefined();
      expect(lines).toEqual([
         'Wiretap | script registry refused "agent__echo": name starts with "agent__", '
            + 'which is reserved for agent-saved scripts',
      ]);
   });

   it('registers a short name with capitals', () => {
      expect(api.registerTool(tool({ name: 'Echo' }))).toEqual({
         ok: true,
         name: 'my-mod__Echo',
      });
      expect(registry.get('my-mod__Echo').definition.moduleId).toBe('my-mod');
   });

   it('refuses a built name over 50 characters with the validator\'s reason', () => {
      /** @type {string} A short name that makes the built name 51 characters. */
      const name = 'a'.repeat(51 - 'my-mod__'.length);
      expect(api.registerTool(tool({ name }))).toEqual({
         ok: false,
         reason: 'name is 51 characters; Claude Code lists it as mcp__wiretap__<name> and the API ' +
            'accepts at most 64, so <moduleId>__<tool> may be at most 50 characters',
      });
      expect(registry.definitions()).toEqual([]);
      expect(api.registerTool(tool({ name: 'a'.repeat(50 - 'my-mod__'.length) })).ok).toBe(true);
   });

   it('refuses a built name two modules collide on, keeping the first module\'s gate', () => {
      expect(api.registerTool(tool({
         moduleId: 'foo',
         name: 'bar__baz',
      })).ok).toBe(true);
      expect(api.registerTool(tool({
         moduleId: 'foo__bar',
         name: 'baz',
      }))).toEqual({
         ok: false,
         reason: 'name "foo__bar__baz" is already registered: choose another tool name',
      });
      expect(registry.get('foo__bar__baz').definition.moduleId).toBe('foo');
   });

   it('never throws', () => {
      expect(api.registerTool(null)).toEqual({
         ok: false,
         reason: 'registerTool takes one object: { moduleId, name, version, description, inputSchema, handler, ' +
            'mutates, requires }',
      });
      const hostile = {
         get moduleId() {
            throw new Error('boom');
         },
      };
      expect(api.registerTool(hostile)).toEqual({
         ok: false,
         reason: 'the registration could not be processed',
      });
   });

   it('refuses a tool that leaves out requires or mutates', () => {
      expect(api.registerTool(tool({ mutates: undefined })).reason).toContain('mutates');
      expect(api.registerTool(tool({ requires: undefined })).reason).toContain('requires');
   });
});

describe('plugin API registerSkill', () => {
   it('is a function of the frozen API', () => {
      expect(Object.isFrozen(api)).toBe(true);
      expect(typeof api.registerSkill).toBe('function');
   });

   it('reads the files and registers <moduleId>__<name> with the raw SKILL.md on a GM client', async () => {
      await expect(api.registerSkill(skillInput())).resolves.toEqual({
         ok: true,
         name: 'my-mod__guide',
      });
      expect(reads).toEqual(['modules/my-mod/skills/guide/SKILL.md']);
      const [stored] = skills.skills();
      expect(stored.name).toBe('my-mod__guide');
      expect(stored.moduleId).toBe('my-mod');
      expect(stored.files[0].text).toBe(skillText('guide'));
   });

   it('reads and registers nothing on a client that is not a GM', async () => {
      gm = false;
      await expect(api.registerSkill(skillInput())).resolves.toEqual({
         ok: true,
         name: 'my-mod__guide',
      });
      expect(reads).toEqual([]);
      expect(skills.skills()).toEqual([]);
   });

   it('refuses an input that is not one object', async () => {
      await expect(api.registerSkill(null)).resolves.toEqual({
         ok: false,
         reason: 'registerSkill takes one object: { moduleId, name, files }',
      });
      expect(lines.at(-1)).toBe('Wiretap | plugin skill refused "<unnamed>": registerSkill takes one object: '
         + '{ moduleId, name, files }');
   });

   it('refuses a module that is not active in this world', async () => {
      await expect(api.registerSkill(skillInput({ moduleId: 'sleeper' }))).resolves.toEqual({
         ok: false,
         reason: 'moduleId "sleeper" is not an active module in this world: pass your own module\'s id and enable '
            + 'the module',
      });
      expect(lines.at(-1)).toContain('Wiretap | plugin skill refused "sleeper__guide": ');
   });

   it('refuses a short name that already carries the prefix and one that is not a short name', async () => {
      await expect(api.registerSkill(skillInput({ name: 'my-mod__guide' }))).resolves.toEqual({
         ok: false,
         reason: 'name already starts with "my-mod__"; pass only the short name, Wiretap adds the prefix',
      });
      for (const name of [
         'my guide',
         '',
         undefined,
         42,
      ]) {
         await expect(api.registerSkill(skillInput({ name }))).resolves.toEqual({
            ok: false,
            reason: 'name is your skill\'s short name: one or more of A-Z, a-z, 0-9, _ and -; Wiretap adds '
               + '"my-mod__" itself',
         });
      }
      expect(reads).toEqual([]);
      expect(skills.skills()).toEqual([]);
   });

   it('gives a malformed module id the registry\'s module-id reason', async () => {
      expect((await api.registerSkill(skillInput({ moduleId: 'My.Mod' }))).reason).toBe(
         'moduleId must be your module\'s id from module.json: one or more of A-Z, a-z, 0-9, _ and - (no dots or '
            + 'spaces)',
      );
      expect(reads).toEqual([]);
   });

   it('refuses a file list the reader refuses', async () => {
      expect((await api.registerSkill(skillInput({ files: ['skills/guide/README.md'] }))).reason)
         .toContain('SKILL.md first');
      expect(lines.at(-1)).toContain('Wiretap | plugin skill refused "my-mod__guide": files lists');
   });

   it('refuses a SKILL.md without frontmatter with the registry\'s reason', async () => {
      readText = async () => 'No frontmatter.\n';
      await expect(api.registerSkill(skillInput())).resolves.toEqual({
         ok: false,
         reason: 'SKILL.md must start with YAML frontmatter: a --- line, a name: line and a description: line, then '
            + 'a --- line',
      });
      expect(skills.skills()).toEqual([]);
   });

   it('refuses a name repeated without case', async () => {
      await api.registerSkill(skillInput());
      expect((await api.registerSkill(skillInput({ name: 'Guide' }))).reason)
         .toBe('name "my-mod__Guide" is already registered: choose another skill name');
   });

   it('never rejects', async () => {
      const hostile = {
         get moduleId() {
            throw new Error('boom');
         },
      };
      await expect(api.registerSkill(hostile)).resolves.toEqual({
         ok: false,
         reason: 'the registration could not be processed',
      });
   });

   it('tracks its registration on the skill registry', async () => {
      void api.registerSkill(skillInput());
      await skills.settled();
      expect(skills.skills().map((skill) => skill.name)).toEqual(['my-mod__guide']);
   });
});

describe('plugin API registerQuery', () => {
   /** @type {object} The `CONFIG` global before the test replaced it. */
   let savedConfig;
   /** @type {Array<[string, Function]>} The names and handlers the API passed to the query registration. */
   let registered;
   /** @type {ReturnType<typeof createPluginApi>} An API whose query registration records each call. */
   let queryApi;

   /**
    * Build the plugin API on the shared fakes with the given query registration.
    * @param {(name: string, handler: Function) => void} registerQuery - Stands in for the query guard's registration:
    * puts the handler, wrapped or not, in `CONFIG.queries` under the name.
    * @returns {ReturnType<typeof createPluginApi>} A fresh plugin API that differs from the shared one only in its
    * query registration.
    */
   function apiWith(registerQuery) {
      return createPluginApi({
         registry,
         skills,
         isModuleActive: (id) => active.has(id),
         isGM: () => gm,
         readText: (path) => readText(path),
         registerQuery,
      });
   }

   beforeEach(() => {
      savedConfig = globalThis.CONFIG;
      globalThis.CONFIG = { queries: {} };
      registered = [];
      queryApi = apiWith((name, handler) => {
         registered.push([
            name,
            handler,
         ]);
         CONFIG.queries[name] = handler;
      });
   });

   afterEach(() => {
      globalThis.CONFIG = savedConfig;
   });

   it('registerQuery registers wiretap.<moduleId>__<name> behind the GM check', () => {
      gm = false;
      /** @type {import('vitest').Mock} The add-on's handler. */
      const handler = vi.fn();
      expect(Object.isFrozen(queryApi)).toBe(true);
      expect(queryApi.apiVersion).toBe(1);
      expect(queryApi.registerQuery({
         moduleId: 'my-mod',
         name: 'ping',
         handler,
      })).toEqual({
         ok: true,
         name: 'wiretap.my-mod__ping',
      });
      // The registration that wraps the handler in the GM check receives the author's handler under the full name.
      expect(registered).toEqual([
         [
            'wiretap.my-mod__ping',
            handler,
         ],
      ]);
   });

   it('registerQuery refuses an inactive module, a prefixed short name, a bad name and a repeat with the registerTool '
      + 'texts', () => {
      expect(queryApi.registerQuery({
         moduleId: 'sleeper',
         name: 'ping',
         handler: vi.fn(),
      })).toEqual({
         ok: false,
         reason: 'moduleId "sleeper" is not an active module in this world: pass your own module\'s id and enable '
            + 'the module',
      });
      expect(lines.at(-1)).toContain('Wiretap | plugin query refused "');
      expect(queryApi.registerQuery({
         moduleId: 'My.Mod',
         name: 'ping',
         handler: vi.fn(),
      })).toEqual({
         ok: false,
         reason: 'moduleId must be your module\'s id from module.json: one or more of A-Z, a-z, 0-9, _ and - (no dots '
            + 'or spaces)',
      });
      expect(queryApi.registerQuery({
         moduleId: 'my-mod',
         name: 'my-mod__ping',
         handler: vi.fn(),
      })).toEqual({
         ok: false,
         reason: 'name already starts with "my-mod__"; pass only the short name, Wiretap adds the prefix',
      });
      for (const name of [
         'my query',
         'my.query',
         '',
         undefined,
         42,
      ]) {
         expect(queryApi.registerQuery({
            moduleId: 'my-mod',
            name,
            handler: vi.fn(),
         })).toEqual({
            ok: false,
            reason: 'name is your query\'s short name: one or more of A-Z, a-z, 0-9, _ and -; Wiretap adds '
               + '"my-mod__" itself',
         });
      }
      expect(registered).toEqual([]);
      expect(queryApi.registerQuery({
         moduleId: 'my-mod',
         name: 'ping',
         handler: vi.fn(),
      }).ok).toBe(true);
      expect(queryApi.registerQuery({
         moduleId: 'my-mod',
         name: 'ping',
         handler: vi.fn(),
      })).toEqual({
         ok: false,
         reason: 'name "wiretap.my-mod__ping" is already registered: choose another query name',
      });
      expect(registered.map(([name]) => name)).toEqual(['wiretap.my-mod__ping']);
   });

   it('registerQuery never throws and refuses a call that is not one object', () => {
      for (const input of [
         null,
         'my-mod',
         [],
      ]) {
         expect(queryApi.registerQuery(input)).toEqual({
            ok: false,
            reason: expect.stringMatching(/^registerQuery takes one object/),
         });
      }
      const hostile = {
         get moduleId() {
            throw new Error('boom');
         },
      };
      expect(queryApi.registerQuery(hostile)).toEqual({
         ok: false,
         reason: 'the registration could not be processed',
      });
      expect(registered).toEqual([]);
   });
});
