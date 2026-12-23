// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
   createAgentScriptStore,
   formatAgentScriptsFile,
} from '../../server/agentScripts.ts';
import { sha256Hex } from '../../shared/skills.js';
import { scratchRoot } from './backupTestHelpers.js';

/** @typedef {import('../../server/agentScripts.ts').AgentScriptStore} AgentScriptStore */
/** @typedef {import('../../server/agentScripts.ts').AgentScriptStoreOptions} AgentScriptStoreOptions */
/** @typedef {import('../../server/agentScripts.ts').AgentScriptInput} AgentScriptInput */
/** @typedef {import('../../server/agentScripts.ts').AgentScriptEntry} AgentScriptEntry */

/** @type {string} The module root, two levels above this test file. */
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** @type {string[]} The source files that must hold no way to remove an entry or a file. */
const AGENT_SCRIPT_SOURCES = [
   path.join(MODULE_ROOT, 'server', 'agentScripts.ts'),
   path.join(MODULE_ROOT, 'server', 'agentScriptTools.ts'),
];

// The patterns below are built from joined strings so that this file's own text never matches them.

/** @type {RegExp[]} A file removal call, a recycle-bin import, and the array calls that drop an entry. */
const REMOVAL_PATTERNS = [
   new RegExp(`\\b(?:${[
      'un' + 'link',
      'r' + 'm',
      'rm' + 'dir',
      're' + 'name',
      'trun' + 'cate',
   ].join('|')})(?:Sync)?\\s*\\(`),
   new RegExp(`(['"\`])${'tra' + 'sh'}\\1`),
   new RegExp(`\\.(?:${[
      'spl' + 'ice',
      'p' + 'op',
      'sh' + 'ift',
   ].join('|')})\\(`),
];

/** @type {string} The refusal of a write over a file that changed on disk after the store read it. */
const CHANGED_MESSAGE = 'The saved-script file changed on disk after the sidecar read it; restart the sidecar to read '
   + 'it again. Nothing changed.';

/** @type {string} The fixed save time every store of these tests reads. */
const SAVED_AT = '2026-11-29T00:00:00.000Z';

/** @type {string} The scratch root of the current test. */
let root;
/** @type {string} The data folder of the current test, inside the scratch root; not created. */
let dataFolder;
/** @type {string[]} The log lines of the current test. */
let lines;
/** @type {AgentScriptStoreOptions} The options every store of the current test is built with. */
let options;
/** @type {AgentScriptStore} The store of the current test, built over a missing data folder. */
let store;

beforeEach(() => {
   root = scratchRoot('agent-scripts');
   dataFolder = path.join(root, 'data');
   lines = [];
   options = {
      dataFolder,
      now: () => new Date(SAVED_AT),
      log: (line) => lines.push(line),
   };
   store = createAgentScriptStore(options);
});

/**
 * Build a save input: a script that doubles a number, with the given fields replaced.
 * @param {Partial<AgentScriptInput>} [overrides] - The fields to replace.
 * @returns {AgentScriptInput} A valid save input with the overrides applied.
 */
function input(overrides = {}) {
   return {
      name: 'agent__double',
      description: 'Double a number.',
      inputSchema: {
         type: 'object',
         properties: { n: { type: 'number' } },
         required: ['n'],
         additionalProperties: false,
      },
      code: 'return args.n * 2;',
      requires: 'api',
      mutates: false,
      ...overrides,
   };
}

/**
 * Build the entry the store writes for an input.
 * @param {AgentScriptInput} saved - The saved input.
 * @param {number} version - The version number to store, counted from 1.
 * @param {boolean} enabled - Whether the entry is enabled.
 * @returns {AgentScriptEntry} The stored entry.
 */
function entryOf(saved, version, enabled) {
   return {
      name: saved.name,
      version,
      sha256: sha256Hex(saved.code),
      code: saved.code,
      description: saved.description,
      inputSchema: saved.inputSchema,
      requires: saved.requires,
      mutates: saved.mutates,
      ...(saved.gate === undefined ? {} : { gate: saved.gate }),
      ...(saved.budgetBytes === undefined ? {} : { budgetBytes: saved.budgetBytes }),
      savedAt: SAVED_AT,
      enabled,
   };
}

/**
 * Write a store file in a data folder, creating the folder.
 * @param {string} dir - The data folder.
 * @param {string} text - The text to put in `agent-scripts.json`.
 * @returns {void}
 */
function writeFile(dir, text) {
   fs.mkdirSync(dir, { recursive: true });
   fs.writeFileSync(path.join(dir, 'agent-scripts.json'), text);
}

/**
 * Read a store's file as bytes.
 * @param {AgentScriptStore} target - The store whose file is read.
 * @returns {Buffer} The file bytes.
 */
function bytes(target) {
   return fs.readFileSync(target.file);
}

/**
 * Read a store's file as parsed JSON.
 * @param {AgentScriptStore} target - The store whose file is read.
 * @returns {{ version: number, entries: AgentScriptEntry[] }} The file content.
 */
function content(target) {
   return JSON.parse(fs.readFileSync(target.file, 'utf8'));
}

/**
 * Build 126 disabled entries of 8000-byte code, enough to put the file over 1,000,000 bytes.
 * @returns {AgentScriptEntry[]} Disabled entries named `agent__s0` to `agent__s125`.
 */
function overCapEntries() {
   return Array.from({ length: 126 }, (_, index) => entryOf(input({
      name: `agent__s${index}`,
      code: '//' + 'x'.repeat(7998),
   }), 1, false));
}

/**
 * Build an argument schema whose root holds a chain of nested object schemas.
 * @param {number} levels - How many object levels below the root.
 * @returns {object} The root object schema that holds the chain.
 */
function deepSchema(levels) {
   /** @type {object} The innermost schema so far. */
   let node = { type: 'string' };
   for (let level = 0; level < levels; level += 1) {
      node = {
         type: 'object',
         properties: { n: node },
      };
   }
   return {
      type: 'object',
      properties: { n: node },
   };
}

/**
 * Build the text of a store file that the store must find unusable.
 * @param {string} kind - Which fault the file has.
 * @returns {string} The file text.
 */
function badFile(kind) {
   /** @type {AgentScriptEntry} A well-formed enabled entry. */
   const good = entryOf(input(), 1, true);
   /** @type {Record<string, AgentScriptEntry[]>} The entries of each formatted fault. */
   const faults = {
      MISMATCH: [{
         ...good,
         sha256: sha256Hex('return 0;'),
      }],
      EXTRA: [{
         ...good,
         note: 'hand edit',
      }],
      REPEAT: [
         entryOf(input(), 1, false),
         entryOf(input({ code: 'return args.n + args.n;' }), 1, true),
      ],
      TWO_ENABLED: [
         good,
         entryOf(input(), 2, true),
      ],
   };
   if (faults[kind] === undefined) {
      return kind;
   }
   return formatAgentScriptsFile({
      version: 1,
      entries: faults[kind],
   });
}

describe('createAgentScriptStore', () => {
   it('starts empty and usable when the file is missing, and creates nothing', () => {
      expect(store.file).toBe(path.join(dataFolder, 'agent-scripts.json'));
      expect(store.usable()).toBe(true);
      expect(store.listed()).toEqual([]);
      expect(fs.existsSync(dataFolder)).toBe(false);
   });

   it('saves version 1 and writes the whole file with every entry field', () => {
      expect(store.save(input())).toEqual({
         ok: true,
         name: 'agent__double',
         version: 1,
      });
      expect(content(store)).toEqual({
         version: 1,
         entries: [entryOf(input(), 1, true)],
      });
      expect(store.listed().map((listing) => listing.tool.name)).toEqual(['agent__double']);
      expect(store.find('agent__double').definition.version).toBe('1.0.0');
      expect(lines).toEqual(['Wiretap sidecar | agent script agent__double version 1 saved']);
   });

   it.skipIf(process.platform === 'win32')('writes the store file at 0o600', () => {
      expect(store.save(input()).ok).toBe(true);
      expect(fs.statSync(store.file).mode & 0o777).toBe(0o600);
   });

   it('writes the file as formatAgentScriptsFile of its content', () => {
      expect(store.save(input()).ok).toBe(true);
      expect(fs.readFileSync(store.file, 'utf8')).toBe(formatAgentScriptsFile(content(store)));
   });

   it('keeps the optional gate and budget in the entry and the listed definition', () => {
      /** @type {AgentScriptInput} A gated input with its own budget. */
      const gated = input({
         gate: 'allowUserWrites',
         budgetBytes: 2000,
      });
      expect(store.save(gated).ok).toBe(true);
      expect(content(store).entries).toEqual([entryOf(gated, 1, true)]);
      expect(store.find('agent__double').definition.result).toEqual({ budgetBytes: 2000 });
      expect(store.find('agent__double').tool.gates).toEqual([{ gate: 'allowUserWrites' }]);
   });

   it('makes a new version that disables the older ones and keeps every entry', () => {
      store.save(input());
      store.save(input({ code: 'return args.n * 3;' }));
      expect(store.save(input({ code: 'return args.n * 3;' }))).toEqual({
         ok: true,
         name: 'agent__double',
         version: 3,
      });
      expect(content(store).entries.map((entry) => [
         entry.version,
         entry.enabled,
      ])).toEqual([
         [
            1,
            false,
         ],
         [
            2,
            false,
         ],
         [
            3,
            true,
         ],
      ]);
      expect(store.find('agent__double').entry.version).toBe(3);
      expect(store.listed()).toHaveLength(1);
   });

   it('disables the enabled entry, keeps it in the file, and lets a later save make a new version', () => {
      store.save(input());
      expect(store.disable('agent__double')).toEqual({
         ok: true,
         name: 'agent__double',
         disabled: 1,
      });
      expect(content(store).entries).toHaveLength(1);
      expect(lines).toContain('Wiretap sidecar | agent script agent__double version 1 disabled');
      expect(store.listed()).toEqual([]);
      expect(store.find('agent__double')).toBeUndefined();
      expect(store.disable('agent__double').code).toBe('AGENT_SCRIPT_NOT_FOUND');
      expect(store.save(input())).toEqual({
         ok: true,
         name: 'agent__double',
         version: 2,
      });
   });

   it('hands out copies, so a caller cannot change the store', () => {
      store.save(input());
      store.listed()[0].entry.enabled = false;
      store.find('agent__double').entry.code = 'return 0;';
      expect(store.find('agent__double').entry).toEqual(entryOf(input(), 1, true));
   });

   it('reads a usable file and lists its enabled entries in file order', () => {
      writeFile(dataFolder, formatAgentScriptsFile({
         version: 1,
         entries: [
            entryOf(input({ name: 'agent__b' }), 1, true),
            entryOf(input({ name: 'agent__a' }), 1, false),
            entryOf(input({ name: 'agent__a' }), 2, true),
         ],
      }));
      /** @type {AgentScriptStore} The store over the written file. */
      const loaded = createAgentScriptStore(options);
      expect(loaded.usable()).toBe(true);
      expect(loaded.listed().map((listing) => [
         listing.entry.name,
         listing.entry.version,
      ])).toEqual([
         [
            'agent__b',
            1,
         ],
         [
            'agent__a',
            2,
         ],
      ]);
      expect(loaded.save(input({ name: 'agent__a' }))).toEqual({
         ok: true,
         name: 'agent__a',
         version: 3,
      });
   });

   it('saves code of 8000 UTF-8 bytes with no warning and code over it with the code guideline warning', () => {
      expect(store.save(input({ code: '//' + 'x'.repeat(7998) }))).toEqual({
         ok: true,
         name: 'agent__double',
         version: 1,
      });
      /** @type {AgentScriptInput} A save whose code is 8003 bytes of UTF-8 in 2669 characters. */
      const large = input({ code: '//' + '€'.repeat(2667) });
      expect(store.save(large)).toEqual({
         ok: true,
         name: 'agent__double',
         version: 2,
         warnings: ['code is 8003 bytes, over the 8000-byte guideline'],
      });
      expect(content(store).entries[1]).toEqual(entryOf(large, 2, true));
      expect(store.find('agent__double').entry.version).toBe(2);
      expect(lines).toContain('Wiretap sidecar | agent script agent__double version 2 warning: code is 8003 bytes, '
         + 'over the 8000-byte guideline');
   });

   it('saves a description over 240 characters with the description guideline warning', () => {
      /** @type {AgentScriptInput} A save whose description is 241 characters. */
      const long = input({ description: 'd'.repeat(241) });
      expect(store.save(long)).toEqual({
         ok: true,
         name: 'agent__double',
         version: 1,
         warnings: ['description is 241 characters, over the 240-character guideline'],
      });
      expect(store.find('agent__double').entry.description).toBe('d'.repeat(241));
      expect(lines).toContain('Wiretap sidecar | agent script agent__double version 1 warning: description is 241 '
         + 'characters, over the 240-character guideline');
   });

   it('saves a result budget over 16000 bytes clamped to 16000 with the budget warning', () => {
      expect(store.save(input({ budgetBytes: 20_000 }))).toEqual({
         ok: true,
         name: 'agent__double',
         version: 1,
         warnings: ['result.budgetBytes is 20000, over the 16000-byte result cap; the cap applies'],
      });
      /** @type {ReturnType<AgentScriptStore['find']>} The listing of the saved script. */
      const listing = store.find('agent__double');
      expect(listing.tool.budgetBytes).toBe(16_000);
      expect(listing.definition.result.budgetBytes).toBe(16_000);
      expect(lines).toContain('Wiretap sidecar | agent script agent__double version 1 warning: result.budgetBytes is '
         + '20000, over the 16000-byte result cap; the cap applies');
   });

   it('saves past 1,000,000 bytes with the store guideline warning, and still disables', () => {
      // 126 disabled entries of 8000-byte code and one enabled entry: the file is over the guideline before the save.
      /** @type {string} The over-cap file text. */
      const text = formatAgentScriptsFile({
         version: 1,
         entries: [
            ...overCapEntries(),
            entryOf(input({ name: 'agent__keep' }), 1, true),
         ],
      });
      expect(Buffer.byteLength(text)).toBeGreaterThan(1_000_000);
      writeFile(dataFolder, text);
      /** @type {AgentScriptStore} The store over the full file. */
      const full = createAgentScriptStore(options);
      /** @type {ReturnType<AgentScriptStore['save']>} The save over the guideline. */
      const saved = full.save(input({
         name: 'agent__tiny',
         code: 'return 1;',
      }));
      expect(saved.ok).toBe(true);
      /** @type {number} The size of the file the save wrote. */
      const size = bytes(full).length;
      expect(size).toBeGreaterThan(Buffer.byteLength(text));
      expect(saved).toEqual({
         ok: true,
         name: 'agent__tiny',
         version: 1,
         warnings: [`the agent script store is ${size} bytes, over the 1000000-byte guideline`],
      });
      expect(full.find('agent__tiny').entry.version).toBe(1);
      expect(lines).toContain(`Wiretap sidecar | agent script agent__tiny version 1 warning: the agent script store `
         + `is ${size} bytes, over the 1000000-byte guideline`);
      expect(full.disable('agent__keep')).toEqual({
         ok: true,
         name: 'agent__keep',
         disabled: 1,
      });
   });

   it.each([
      [
         'not JSON',
         '{',
      ],
      [
         'another format version',
         '{"version":2,"entries":[]}',
      ],
      [
         'entries not an array',
         '{"version":1,"entries":{}}',
      ],
      [
         'a hash that does not match',
         'MISMATCH',
      ],
      [
         'an extra entry key',
         'EXTRA',
      ],
      [
         'a repeated name and version',
         'REPEAT',
      ],
      [
         'two enabled versions of one name',
         'TWO_ENABLED',
      ],
   ])('treats an unusable file (%s) as unusable and never overwrites it', (label, kind) => {
      writeFile(dataFolder, badFile(kind));
      /** @type {AgentScriptStore} The store over the bad file. */
      const bad = createAgentScriptStore(options);
      /** @type {Buffer} The file before any call. */
      const before = bytes(bad);
      expect(bad.usable()).toBe(false);
      expect(bad.listed()).toEqual([]);
      expect(bad.find('agent__double')).toBeUndefined();
      expect(bad.save(input())).toEqual({
         ok: false,
         code: 'AGENT_SCRIPTS_UNUSABLE',
         message: 'The saved-script file agent-scripts.json could not be read, so saving is off; the GM can move it '
            + 'from Wiretap\'s data folder to the recycle bin by hand and restart the sidecar.',
      });
      expect(bad.disable('agent__double').code).toBe('AGENT_SCRIPTS_UNUSABLE');
      expect(bytes(bad).equals(before)).toBe(true);
      expect(lines.filter((line) => line.startsWith('Wiretap sidecar | agent scripts unusable'))).toHaveLength(1);
   });

   it('names the reason a file is unusable in its one log line', () => {
      writeFile(dataFolder, badFile('TWO_ENABLED'));
      createAgentScriptStore(options);
      expect(lines).toEqual([
         'Wiretap sidecar | agent scripts unusable, no saved tool is listed and saving is off: agent__double has '
            + 'more than one enabled entry',
      ]);
   });

   it('skips an entry that fails the current validator, logs it once and keeps the rest usable', () => {
      writeFile(dataFolder, formatAgentScriptsFile({
         version: 1,
         entries: [
            entryOf(input({ name: 'agent__good' }), 1, true),
            entryOf(input({
               name: 'agent__bad',
               requires: 'none',
            }), 1, true),
         ],
      }));
      /** @type {AgentScriptStore} The store over the mixed file. */
      const mixed = createAgentScriptStore(options);
      expect(mixed.usable()).toBe(true);
      expect(mixed.listed().map((listing) => listing.tool.name)).toEqual(['agent__good']);
      expect(mixed.save(input({ name: 'agent__other' })).ok).toBe(true);
      expect(lines.filter((line) => line.includes('agent script agent__bad version 1 is not listed: ')))
         .toHaveLength(1);
      expect(mixed.disable('agent__bad')).toEqual({
         ok: true,
         name: 'agent__bad',
         disabled: 1,
      });
   });

   it('refuses only a stored entry whose schema nests 1,200 object levels, logs it once and loads the rest', () => {
      writeFile(dataFolder, formatAgentScriptsFile({
         version: 1,
         entries: [
            entryOf(input({ name: 'agent__good' }), 1, true),
            entryOf(input({
               name: 'agent__deep',
               inputSchema: deepSchema(1200),
            }), 1, true),
         ],
      }));
      /** @type {AgentScriptStore} The store over the file holding the deep entry. */
      const loaded = createAgentScriptStore(options);
      expect(loaded.usable()).toBe(true);
      expect(loaded.listed().map((listing) => listing.tool.name)).toEqual(['agent__good']);
      expect(lines).toEqual([
         'Wiretap sidecar | agent script agent__deep version 1 is not listed: the schema could not be processed: it '
            + 'nests deeper than this process can walk',
      ]);
      expect(loaded.save(input({ name: 'agent__other' })).ok).toBe(true);
      expect(loaded.disable('agent__deep')).toEqual({
         ok: true,
         name: 'agent__deep',
         disabled: 1,
      });
   });

   it('refuses to save a schema that nests 1,200 object levels and writes nothing', () => {
      expect(store.save(input({ inputSchema: deepSchema(1200) }))).toEqual({
         ok: false,
         code: 'AGENT_SCRIPT_INVALID',
         message: 'the schema could not be processed: it nests deeper than this process can walk',
      });
      expect(fs.existsSync(store.file)).toBe(false);
   });

   it.each([
      [
         'handleArgs',
         ['n'],
      ],
      [
         'requiresUserInteraction',
         true,
      ],
      [
         'destructive',
         false,
      ],
   ])('skips an entry that carries %s, logs it once and keeps the rest usable', (field, value) => {
      writeFile(dataFolder, formatAgentScriptsFile({
         version: 1,
         entries: [
            entryOf(input({ name: 'agent__good' }), 1, true),
            {
               ...entryOf(input({ name: 'agent__extra' }), 1, true),
               [field]: value,
            },
         ],
      }));
      /** @type {AgentScriptStore} The store over the file. */
      const loaded = createAgentScriptStore(options);
      expect(loaded.usable()).toBe(true);
      expect(loaded.listed().map((listing) => listing.tool.name)).toEqual(['agent__good']);
      expect(loaded.find('agent__extra')).toBeUndefined();
      expect(lines).toEqual([
         `Wiretap sidecar | agent script agent__extra version 1 is not listed: ${field} is not a field of a saved `
            + 'script',
      ]);
   });

   it('refuses a symbolic link at the store file itself', ({ skip }) => {
      /** @type {string} The file the link points at. */
      const target = path.join(root, 'elsewhere.json');
      fs.writeFileSync(target, formatAgentScriptsFile({
         version: 1,
         entries: [],
      }));
      fs.mkdirSync(dataFolder);
      try {
         fs.symlinkSync(target, store.file, 'file');
      } catch (error) {
         if (error.code === 'EPERM') {
            skip('creating a file symbolic link needs Windows Developer Mode or an elevated shell');
         }
         throw error;
      }
      /** @type {AgentScriptStore} The store over the linked file. */
      const linked = createAgentScriptStore(options);
      expect(linked.usable()).toBe(false);
      expect(lines).toEqual([
         'Wiretap sidecar | agent scripts unusable, no saved tool is listed and saving is off: the data folder or '
            + 'the file is a symbolic link',
      ]);
      expect(linked.save(input()).code).toBe('AGENT_SCRIPTS_UNUSABLE');
      expect(fs.readFileSync(target, 'utf8')).toBe(formatAgentScriptsFile({
         version: 1,
         entries: [],
      }));
   });

   it('refuses a junction at the data folder and writes nothing through it', () => {
      /** @type {string} The directory the junction points at. */
      const target = path.join(root, 'elsewhere');
      fs.mkdirSync(target);
      fs.symlinkSync(target, dataFolder, 'junction');
      /** @type {AgentScriptStore} The store over the linked folder. */
      const linked = createAgentScriptStore(options);
      expect(linked.usable()).toBe(false);
      expect(lines).toEqual([
         'Wiretap sidecar | agent scripts unusable, no saved tool is listed and saving is off: the data folder or '
            + 'the file is a symbolic link',
      ]);
      expect(linked.save(input()).code).toBe('AGENT_SCRIPTS_UNUSABLE');
      expect(fs.readdirSync(target)).toEqual([]);
   });

   it('refuses an invalid definition with the validator reason and writes nothing', () => {
      expect(store.save(input({ name: 'agent__Bad' }))).toEqual({
         ok: false,
         code: 'AGENT_SCRIPT_INVALID',
         message: 'name must be 1 to 50 characters of a-z, 0-9, _ or -, starting with a letter',
      });
      expect(store.save(input({
         inputSchema: {
            type: 'object',
            properties: {
               t: {
                  type: 'string',
                  pattern: 'a',
               },
            },
         },
      })).code).toBe('AGENT_SCRIPT_INVALID');
      expect(fs.existsSync(store.file)).toBe(false);
   });

   it('reports a write failure and keeps the store as it was', () => {
      fs.mkdirSync(store.file, { recursive: true });
      expect(store.save(input())).toEqual({
         ok: false,
         code: 'AGENT_SCRIPTS_WRITE_FAILED',
         message: 'The saved-script file could not be written; nothing changed.',
      });
      expect(store.listed()).toEqual([]);
      expect(lines.some((line) => line.startsWith('Wiretap sidecar | agent scripts could not be written: ')))
         .toBe(true);
   });

   it('refuses to write over a file another store wrote after this one read it', () => {
      /** @type {AgentScriptStore} A second store over the same data folder, read while the file was missing. */
      const other = createAgentScriptStore(options);
      expect(store.save(input()).ok).toBe(true);
      /** @type {Buffer} The file the first store wrote. */
      const before = bytes(store);
      expect(other.save(input({ name: 'agent__other' }))).toEqual({
         ok: false,
         code: 'AGENT_SCRIPTS_WRITE_FAILED',
         message: CHANGED_MESSAGE,
      });
      expect(other.disable('agent__double').code).toBe('AGENT_SCRIPT_NOT_FOUND');
      expect(bytes(store).equals(before)).toBe(true);
      expect(other.listed()).toEqual([]);
      expect(lines).toContain('Wiretap sidecar | agent scripts not written: the file changed on disk after it was '
         + 'read');
   });

   it('refuses to write over a file edited by hand after the store read it', () => {
      expect(store.save(input()).ok).toBe(true);
      /** @type {string} The hand-edited text. */
      const edited = formatAgentScriptsFile({
         version: 1,
         entries: [entryOf(input({ name: 'agent__hand' }), 1, true)],
      });
      fs.writeFileSync(store.file, edited);
      expect(store.disable('agent__double')).toEqual({
         ok: false,
         code: 'AGENT_SCRIPTS_WRITE_FAILED',
         message: CHANGED_MESSAGE,
      });
      expect(fs.readFileSync(store.file, 'utf8')).toBe(edited);
      expect(store.find('agent__double').entry.enabled).toBe(true);
   });

   it('refuses a disable after the file was moved away by hand and does not write the old content back', () => {
      expect(store.save(input()).ok).toBe(true);
      fs.renameSync(store.file, path.join(root, 'moved.json'));
      expect(store.disable('agent__double')).toEqual({
         ok: false,
         code: 'AGENT_SCRIPTS_WRITE_FAILED',
         message: CHANGED_MESSAGE,
      });
      expect(store.save(input({ name: 'agent__other' })).code).toBe('AGENT_SCRIPTS_WRITE_FAILED');
      expect(fs.existsSync(store.file)).toBe(false);
   });

   it('refuses a save whose next version would pass 999,999,999, for that name only', () => {
      writeFile(dataFolder, formatAgentScriptsFile({
         version: 1,
         entries: [
            entryOf(input(), 999_999_999, false),
            entryOf(input({ name: 'agent__near' }), 999_999_998, false),
         ],
      }));
      /** @type {AgentScriptStore} The store over the file with a hand-set version. */
      const high = createAgentScriptStore(options);
      expect(high.save(input())).toEqual({
         ok: false,
         code: 'AGENT_SCRIPT_INVALID',
         message: 'agent__double already has version 999999999; a saved script\'s version may be at most 999999999; '
            + 'save it under another name.',
      });
      expect(high.save(input({ name: 'agent__near' }))).toEqual({
         ok: true,
         name: 'agent__near',
         version: 999_999_999,
      });
      expect(high.save(input({ name: 'agent__other' })).ok).toBe(true);
   });

   it('names the stored version when a hand-edited entry holds a version above 999,999,999', () => {
      writeFile(dataFolder, formatAgentScriptsFile({
         version: 1,
         entries: [entryOf(input(), 1_500_000_000, false)],
      }));
      /** @type {AgentScriptStore} The store over the file with a version past the bound. */
      const high = createAgentScriptStore(options);
      expect(high.usable()).toBe(true);
      expect(high.save(input())).toEqual({
         ok: false,
         code: 'AGENT_SCRIPT_INVALID',
         message: 'agent__double already has version 1500000000; a saved script\'s version may be at most 999999999; '
            + 'save it under another name.',
      });
   });

   it('keeps every refusal and warning within 256 bytes and never quotes the code', () => {
      /** @type {string} A marker that appears only in the code. */
      const marker = 'MARKER_CODE_TEXT';
      /** @type {ReturnType<AgentScriptStore['save']>} A save over the code guideline, accepted with its warning. */
      const large = store.save(input({ code: marker + '€'.repeat(2667) }));
      expect(large.ok).toBe(true);
      /** @type {string[]} The warnings and refusal messages. */
      const messages = [
         ...large.warnings,
         store.save(input({
            name: 'agent__Bad',
            code: marker,
         })).message,
         store.disable('agent__' + 'x'.repeat(200)).message,
      ];
      for (const message of messages) {
         expect(Buffer.byteLength(message)).toBeLessThanOrEqual(256);
         expect(message).not.toContain(marker);
      }
      expect(lines.join('\n')).not.toContain(marker);
   });

   it('names a missing script in the not-found message, cut to 64 bytes', () => {
      expect(store.disable('agent__missing')).toEqual({
         ok: false,
         code: 'AGENT_SCRIPT_NOT_FOUND',
         message: 'No enabled saved script named "agent__missing"; list the tools to see the agent__ names.',
      });
   });

   it('notifies subscribers after a save and a disable, never after a refusal', () => {
      /** @type {ReturnType<typeof vi.fn>} The listener under test. */
      const listener = vi.fn();
      /** @type {() => void} Removes the listener. */
      const unsubscribe = store.subscribe(listener);
      store.save(input());
      store.save(input({ name: 'agent__Bad' }));
      store.disable('agent__double');
      expect(listener).toHaveBeenCalledTimes(2);
      unsubscribe();
      store.save(input());
      expect(listener).toHaveBeenCalledTimes(2);
   });

   it('logs a throwing listener and still runs the others', () => {
      /** @type {ReturnType<typeof vi.fn>} A listener that runs after the throwing one. */
      const after = vi.fn();
      store.subscribe(() => {
         throw new Error('listener broke');
      });
      store.subscribe(after);
      expect(store.save(input()).ok).toBe(true);
      expect(after).toHaveBeenCalledTimes(1);
      expect(lines).toContain('Wiretap sidecar | agent script listener failed: listener broke');
   });

   it('exposes no way to remove an entry or the file', () => {
      expect(Object.keys(store).sort()).toEqual([
         'disable',
         'file',
         'find',
         'listed',
         'save',
         'subscribe',
         'usable',
      ]);
      for (const source of AGENT_SCRIPT_SOURCES) {
         /** @type {string} The source text. */
         const text = fs.readFileSync(source, 'utf8');
         for (const pattern of REMOVAL_PATTERNS) {
            expect(pattern.test(text), source + ' ' + pattern).toBe(false);
         }
      }
   });

   it('has removal patterns that catch what they ban', () => {
      /** @type {string[]} Text each pattern must match. */
      const banned = [
         ['fs.', 'unlink', 'Sync(file)'].join(''),
         ['fs.', 're', 'name(a, b)'].join(''),
         ['fs.', 'trun', 'cate(file)'].join(''),
         ['import t from \'', 'tra', 'sh\';'].join(''),
         ['entries.', 'spl', 'ice(0, 1)'].join(''),
         ['entries.', 'p', 'op()'].join(''),
      ];
      for (const text of banned) {
         expect(REMOVAL_PATTERNS.some((pattern) => pattern.test(text)), text).toBe(true);
      }
      expect(REMOVAL_PATTERNS.some((pattern) => pattern.test('truncateUtf8(text, 256)'))).toBe(false);
   });
});
