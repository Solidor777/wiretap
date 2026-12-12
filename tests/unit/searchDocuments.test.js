import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getBudget } from '$shared/budgets.js';
import { compileSchema } from '$shared/schemaValidate.js';
import { validateScriptDefinition } from '$shared/scripts.js';
import { createCallTool } from '~/bridge/scripts/callTool.js';
import { searchDocumentsDefinition } from '~/bridge/scripts/definitions.js';
import { registerShippedScripts } from '~/bridge/scripts/index.js';
import { createScriptRegistry } from '~/bridge/scripts/registry.js';
import { searchDocuments } from '~/bridge/scripts/search.js';
import { searchDocumentsHandler } from '~/bridge/scripts/searchDocuments.js';
import { BEST_PRACTICE } from '~/bridge/scripts/sizeNotes.js';
import { installWorld, mockDocument, removeWorld } from './mockDocuments.js';

/** @type {TextEncoder} Measures serialized sizes in UTF-8 bytes. */
const ENCODER = new TextEncoder();

/** @type {(params: unknown) => Promise<any>} The callTool handler over a registry of the shipped scripts. */
let callTool;

/**
 * Call search_documents.
 * @param {Record<string, unknown>} args - The arguments.
 * @returns {Promise<any>} The result.
 */
function search(args) {
   return callTool({
      name: 'search_documents',
      arguments: args,
   });
}

/**
 * Build mocked actors named `MOCK_Actor_<index>`.
 * @param {number} count - How many actors.
 * @param {(index: number) => Partial<import('./mockDocuments.js').MockDocumentOptions>} [extra] - Per-actor fields.
 * @returns {import('./mockDocuments.js').MockDocument[]} Actors named in ascending order.
 */
function actors(count, extra = () => ({})) {
   return Array.from({ length: count }, (_, index) =>
      mockDocument(
         {
            documentName: 'Actor',
            id: `MOCKACTOR${String(index).padStart(7, '0')}`,
            name: `MOCK_Actor_${String(index).padStart(3, '0')}`,
            type: index % 2 === 0 ? 'player' : 'npc',
            source: {
               system: {
                  rarity: index % 3 === 0 ? 'common' : 'rare',
                  level: index,
                  nested: { flag: index % 5 === 0 },
                  notes: 'N'.repeat(300),
               },
            },
            ...extra(index),
         },
         vi.fn,
      ),
   );
}

beforeEach(() => {
   const registry = createScriptRegistry({ log: () => {} });
   registerShippedScripts(registry);
   callTool = createCallTool({ registry });
});

afterEach(() => {
   removeWorld();
   delete globalThis.lastIndexFields;
   delete globalThis.CONFIG;
});

describe('search_documents definition', () => {
   it('is a read-only api script that registers and declares sort and parentType', () => {
      // The listed size and the description length are best-practice sizes that only warn, so they are not pinned.
      const outcome = validateScriptDefinition(searchDocumentsDefinition, 'shipped');
      expect(outcome.ok).toBe(true);
      expect(searchDocumentsDefinition.mutates).toBe(false);
      expect(searchDocumentsDefinition.requires).toBe('api');
      expect(searchDocumentsDefinition.gate).toBeUndefined();
      expect(searchDocumentsDefinition.result.budgetBytes).toBe(getBudget('SEARCH_PAGE_MAX_BYTES').value);
      /** @type {import('$shared/scripts.js').ScriptDefinition} The definition under test. */
      const { name, inputSchema } = searchDocumentsDefinition;
      expect(compileSchema(inputSchema, { tool: name }).ok).toBe(true);
      expect(Object.keys(inputSchema.properties)).toEqual(expect.arrayContaining([
         'sort',
         'parentType',
      ]));
   });

   it('requires documentName and sets no use bound on limit, filters, fields, query or cursor', () => {
      /** @type {{ properties: Record<string, any>, required: string[] }} The input schema under test. */
      const { properties, required } = searchDocumentsDefinition.inputSchema;
      expect(required).toEqual(['documentName']);
      expect(properties.limit).toEqual({
         type: 'integer',
         minimum: 1,
      });
      expect(properties.filters).toEqual({
         type: 'array',
         items: { type: 'string' },
      });
      expect(properties.fields).toEqual(properties.filters);
      expect(properties.query).toEqual({ type: 'string' });
      expect(properties.cursor).toEqual({ type: 'string' });
      expect(properties.maxBytes).toBeUndefined();
   });

   it('refuses what the schema bounds before anything is read', async () => {
      installWorld({ documents: actors(3) }, vi.fn);
      for (const args of [
         {
            documentName: 'Actor',
            limit: 0,
         },
         {
            documentName: 'Actor',
            limit: 2.5,
         },
         {},
      ]) {
         await expect(search(args)).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      }
   });

   it('searches past every best-practice size: limit, filters, fields, field path, query and filter text', async () => {
      installWorld({ documents: actors(130) }, vi.fn);
      /** @type {string} A field path longer than 64 bytes that names nothing. */
      const longField = `system.${'k'.repeat(80)}`;
      const result = await search({
         documentName: 'Actor',
         query: 'MOCK_Actor_',
         limit: 120,
         filters: Array.from({ length: 6 }, () => 'system.rarity=common'),
         fields: [
            longField,
            ...Array.from({ length: 21 }, (_, index) => `system.f${index}`),
         ],
      });
      expect(result.total).toBe(44);
      expect(ENCODER.encode(JSON.stringify(result)).length).toBeLessThanOrEqual(
         getBudget('SEARCH_PAGE_MAX_BYTES').value,
      );
   });

   it('refuses an undeclared maxBytes argument: the page budget is not a caller choice', async () => {
      installWorld({ documents: actors(3) }, vi.fn);
      await expect(
         search({
            documentName: 'Actor',
            maxBytes: 16000,
         }),
      ).rejects.toMatchObject({ code: 'ARGS_INVALID' });
   });
});

describe('search_documents paging', () => {
   it('lists rows as [uuid, name, type] in name order with the total and no cursor when all fit', async () => {
      installWorld({ documents: actors(3) }, vi.fn);
      const result = await search({ documentName: 'Actor' });
      expect(result).toEqual({
         rows: [
            [
               'Actor.MOCKACTOR0000000',
               'MOCK_Actor_000',
               'player',
            ],
            [
               'Actor.MOCKACTOR0000001',
               'MOCK_Actor_001',
               'npc',
            ],
            [
               'Actor.MOCKACTOR0000002',
               'MOCK_Actor_002',
               'player',
            ],
         ],
         total: 3,
      });
   });

   it('defaults to 20 rows, pages through every row exactly once and ends without a cursor', async () => {
      installWorld({ documents: actors(45) }, vi.fn);
      const seen = [];
      let cursor;
      let pages = 0;
      do {
         const page = await search({
            documentName: 'Actor',
            ...(cursor ? { cursor } : {}),
         });
         expect(page.total).toBe(45 - pages * 20);
         expect(page.rows.length).toBe(pages < 2 ? 20 : 5);
         seen.push(...page.rows.map((row) => row[0]));
         cursor = page.nextCursor;
         pages += 1;
      } while (cursor !== undefined);
      expect(pages).toBe(3);
      expect(new Set(seen).size).toBe(45);
      expect(seen).toEqual([...seen].sort((a, b) => (a < b ? -1 : 1)));
   });

   it('honours limit and returns the same order for the same query', async () => {
      installWorld({ documents: actors(30) }, vi.fn);
      const first = await search({
         documentName: 'Actor',
         limit: 7,
      });
      const again = await search({
         documentName: 'Actor',
         limit: 7,
      });
      expect(first.rows).toHaveLength(7);
      expect(first).toEqual(again);
      expect(first.fieldsDropped).toBeUndefined();
      expect(first.nextCursor).toEqual(expect.any(String));
      expect(new TextEncoder().encode(first.nextCursor).length).toBeLessThanOrEqual(256);
   });

   it('keeps the cursor stable when a document is added or removed between pages', async () => {
      const all = actors(30);
      installWorld({ documents: all }, vi.fn);
      const first = await search({
         documentName: 'Actor',
         limit: 10,
      });
      const last = first.rows.at(-1)[0];
      // A row before the cursor is removed and one before it is added; the next page still starts after the last row.
      const added = mockDocument(
         {
            documentName: 'Actor',
            id: 'MOCKACTORAAAAAAA',
            name: 'MOCK_Actor_000a',
            type: 'npc',
         },
         vi.fn,
      );
      installWorld({ documents: [
         ...all.slice(1),
         added,
      ] }, vi.fn);
      const next = await search({
         documentName: 'Actor',
         limit: 10,
         cursor: first.nextCursor,
      });
      expect(next.rows[0][1]).toBe('MOCK_Actor_010');
      expect(next.rows.map((row) => row[0])).not.toContain(last);
      expect(next.rows).toHaveLength(10);
   });

   it('refuses a cursor that is not one of ours', async () => {
      installWorld({ documents: actors(3) }, vi.fn);
      for (const cursor of [
         'nope',
         'e30',
         btoa('[1,2]'),
         btoa('["a"]'),
      ]) {
         await expect(search({
            documentName: 'Actor',
            cursor,
         })).rejects.toMatchObject({ code: 'CURSOR_INVALID' });
      }
   });

   it('holds a page of 100 long rows with fields to the page budget and loses no row across pages', async () => {
      installWorld(
         {
            documents: actors(100, (index) => ({ name: `MOCK_${'L'.repeat(60)}_${String(index).padStart(3, '0')}` })),
         },
         vi.fn,
      );
      const seen = [];
      let cursor;
      do {
         const page = await search({
            documentName: 'Actor',
            limit: 100,
            fields: [
               'system.notes',
               'system.level',
               'system.rarity',
            ],
            ...(cursor ? { cursor } : {}),
         });
         expect(ENCODER.encode(JSON.stringify(page)).length).toBeLessThanOrEqual(
            getBudget('SEARCH_PAGE_MAX_BYTES').value,
         );
         expect(page.rows.length).toBeGreaterThan(0);
         seen.push(...page.rows.map((row) => row[0]));
         cursor = page.nextCursor;
      } while (cursor !== undefined);
      expect(new Set(seen).size).toBe(100);
   });
});

describe('search_documents limit clamps', () => {
   it('pages past the best-practice limit, stopped only by the page budget, and clamps a limit below 1', async () => {
      // Short names and uuids keep 150 rows inside the page budget, so the limit is the only bound reached.
      const small = actors(150, (index) => ({
         uuid: `A.${index}`,
         name: `n${String(index).padStart(3, '0')}`,
      }));
      installWorld({ documents: small }, vi.fn);
      const huge = await searchDocuments({
         documentName: 'Actor',
         limit: 500,
         filters: [],
      });
      expect(huge.rows).toHaveLength(150);
      expect((await searchDocuments({
         documentName: 'Actor',
         limit: 120,
      })).rows).toHaveLength(120);
      expect((await searchDocuments({
         documentName: 'Actor',
         limit: 0,
      })).rows).toHaveLength(1);
      expect((await searchDocuments({
         documentName: 'Actor',
         limit: -5,
      })).rows).toHaveLength(1);
      expect((await searchDocuments({
         documentName: 'Actor',
         limit: 2.9,
      })).rows).toHaveLength(2);
      expect((await searchDocuments({ documentName: 'Actor' })).rows).toHaveLength(20);
   });
});

describe('search_documents filter count', () => {
   it('applies more than 5 filters, each one narrowing the result', async () => {
      installWorld({ documents: actors(4) }, vi.fn);
      const filters = Array.from({ length: 5 }, () => 'system.rarity=common');
      expect((await searchDocuments({
         documentName: 'Actor',
         filters: [
            ...filters,
            'system.type=player',
         ],
      })).total).toBe(0);
      expect((await searchDocuments({
         documentName: 'Actor',
         filters: [
            ...filters,
            'system.level=3',
         ],
      })).total).toBe(1);
      expect((await searchDocuments({
         documentName: 'Actor',
         filters,
      })).total).toBe(2);
   });
});

describe('search_documents matching', () => {
   it('matches the query as a case-insensitive name substring and the type exactly', async () => {
      installWorld({ documents: actors(12) }, vi.fn);
      const named = await search({
         documentName: 'Actor',
         query: 'actor_00',
      });
      expect(named.total).toBe(10);
      const typed = await search({
         documentName: 'Actor',
         type: 'npc',
      });
      expect(typed.total).toBe(6);
      expect(typed.rows.every((row) => row[2] === 'npc')).toBe(true);
      const both = await search({
         documentName: 'Actor',
         type: 'npc',
         query: 'ACTOR_01',
      });
      expect(both.rows.map((row) => row[1])).toEqual(['MOCK_Actor_011']);
   });

   it('filters on equality of scalar values at dotted paths, with numbers and booleans as text', async () => {
      installWorld({ documents: actors(30) }, vi.fn);
      const common = await search({
         documentName: 'Actor',
         filters: ['system.rarity=common'],
      });
      expect(common.total).toBe(10);
      const level = await search({
         documentName: 'Actor',
         filters: ['system.level=7'],
      });
      expect(level.rows.map((row) => row[1])).toEqual(['MOCK_Actor_007']);
      const flag = await search({
         documentName: 'Actor',
         filters: ['system.nested.flag=true'],
      });
      expect(flag.total).toBe(6);
      const both = await search({
         documentName: 'Actor',
         filters: [
            'system.rarity=common',
            'system.nested.flag=true',
         ],
      });
      expect(both.rows.map((row) => row[1])).toEqual([
         'MOCK_Actor_000',
         'MOCK_Actor_015',
      ].sort());
   });

   it('matches nothing for a path that is absent or not a scalar', async () => {
      installWorld({ documents: actors(5) }, vi.fn);
      expect((await search({
         documentName: 'Actor',
         filters: ['system.absent=1'],
      })).total).toBe(0);
      expect((await search({
         documentName: 'Actor',
         filters: ['system.nested=1'],
      })).total).toBe(0);
   });

   it('refuses a malformed filter, a wildcard, an unsafe segment and a too-long path', async () => {
      installWorld({ documents: actors(2) }, vi.fn);
      for (const filter of [
         'noequals',
         '=value',
         'items.*.name=x',
         '__proto__.x=1',
         `${'a'.repeat(600)}=1`,
      ]) {
         await expect(search({
            documentName: 'Actor',
            filters: [filter],
         })).rejects.toMatchObject({
            code: expect.stringMatching(/^(ARGS_INVALID|PATH_)/),
         });
      }
   });

   it('adds the requested fields to each row as a flat map of scalars, shortening long strings', async () => {
      installWorld({ documents: actors(2) }, vi.fn);
      const result = await search({
         documentName: 'Actor',
         fields: [
            'system.level',
            'system.notes',
            'system.nested',
            'system.absent',
         ],
      });
      expect(result.rows[1][3]['system.level']).toBe(1);
      expect(new TextEncoder().encode(result.rows[1][3]['system.notes']).length).toBeLessThanOrEqual(64);
      expect(Object.keys(result.rows[1][3])).toEqual([
         'system.level',
         'system.notes',
      ]);
   });

   it('rejects an unknown class and a class that is not a world collection', async () => {
      installWorld({ documents: actors(1) }, vi.fn);
      await expect(search({ documentName: 'Nonsense' })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      await expect(search({ documentName: 'ActiveEffect' })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
   });
});

describe('search_documents exclusions', () => {
   /**
    * Install settings, one inside the wiretap namespace per gate name and two outside it.
    * @returns {void}
    */
   function worldWithSettings() {
      const make = (id, key, value) => {
         const setting = mockDocument(
            {
               documentName: 'Setting',
               id,
               name: key,
               source: {
                  key,
                  value,
               },
            },
            vi.fn,
         );
         setting.key = key;
         return setting;
      };
      installWorld(
         {
            documents: [
               make('MOCKSETTING00001', 'wiretap.allowMacroExecution', 'true'),
               make('MOCKSETTING00002', 'WIRETAP.allowUserWrites', 'true'),
               make('MOCKSETTING00003', 'core.mock', '1'),
               make('MOCKSETTING00004', 'core.other', '2'),
            ],
         },
         vi.fn,
      );
   }

   it('never lists, counts or matches a wiretap setting', async () => {
      worldWithSettings();
      const listed = await search({ documentName: 'Setting' });
      expect(listed.total).toBe(2);
      expect(JSON.stringify(listed)).not.toContain('wiretap');
      expect(JSON.stringify(listed).toLowerCase()).not.toContain('wiretap');
      const byName = await search({
         documentName: 'Setting',
         query: 'wiretap',
      });
      expect(byName).toEqual({
         rows: [],
         total: 0,
      });
      const byValue = await search({
         documentName: 'Setting',
         filters: ['value=true'],
      });
      expect(byValue).toEqual({
         rows: [],
         total: 0,
      });
   });

   it('answers a filter on a wiretap key like a filter on a key that does not exist', async () => {
      worldWithSettings();
      const present = await search({
         documentName: 'Setting',
         filters: ['key=wiretap.allowMacroExecution'],
      });
      const absent = await search({
         documentName: 'Setting',
         filters: ['key=wiretap.doesNotExist'],
      });
      expect(present).toEqual(absent);
   });

   it('refuses a filter or a field on a User password path and never returns one', async () => {
      const user = mockDocument(
         {
            documentName: 'User',
            id: 'MOCKUSER00000001',
            name: 'MOCK_User',
            source: {
               role: 4,
               password: 'MOCK_HASH',
               passwordSalt: 'MOCK_SALT',
            },
         },
         vi.fn,
      );
      installWorld({ documents: [user] }, vi.fn);
      for (const args of [
         { filters: ['password=MOCK_HASH'] },
         { filters: ['passwordSalt=x'] },
         { fields: ['password'] },
         { fields: [
            'passwordSalt',
            'role',
         ] },
      ]) {
         await expect(search({
            documentName: 'User',
            ...args,
         })).rejects.toMatchObject({ code: 'PATH_EXCLUDED' });
      }
      const ok = await search({
         documentName: 'User',
         filters: ['role=4'],
         fields: ['role'],
      });
      expect(ok.rows[0][3]).toEqual({ role: 4 });
      expect(JSON.stringify(ok)).not.toContain('MOCK_HASH');
      // The same names on a class that has no such field are ordinary paths.
      installWorld({ documents: actors(1, () => ({ source: { password: 'x' } })) }, vi.fn);
      expect((await search({
         documentName: 'Actor',
         filters: ['password=x'],
      })).total).toBe(1);
   });
});

describe('search_documents scopes', () => {
   it('searches a compendium through its index with only the requested fields and loads no document', async () => {
      const packed = actors(6, (index) => ({ uuid: `Compendium.mock.actors.Actor.MOCKACTOR000000${index}` }));
      installWorld({ packs: { 'mock.actors': packed } }, vi.fn);
      const result = await search({
         documentName: 'Actor',
         pack: 'mock.actors',
         filters: ['system.rarity=common'],
         fields: ['system.level'],
         limit: 5,
      });
      expect(globalThis.lastIndexFields.sort()).toEqual([
         'system.level',
         'system.rarity',
      ]);
      expect(result.total).toBe(2);
      expect(result.rows[0][0]).toMatch(/^Compendium\.mock\.actors\.Actor\./);
      expect(result.rows[0][3]).toEqual({ 'system.level': 0 });
      expect(globalThis.fromUuid).not.toHaveBeenCalled();
   });

   it('answers DOC_NOT_FOUND for a missing pack or a pack of another class and refuses excluded classes', async () => {
      installWorld({ packs: { 'mock.actors': actors(1) } }, vi.fn);
      await expect(search({
         documentName: 'Actor',
         pack: 'mock.missing',
      })).rejects.toMatchObject({
         code: 'DOC_NOT_FOUND',
      });
      await expect(search({
         documentName: 'Item',
         pack: 'mock.actors',
      })).rejects.toMatchObject({
         code: 'DOC_NOT_FOUND',
      });
      await expect(search({
         documentName: 'Setting',
         pack: 'mock.actors',
      })).rejects.toMatchObject({
         code: 'ARGS_INVALID',
      });
      await expect(search({
         documentName: 'User',
         pack: 'mock.actors',
      })).rejects.toMatchObject({
         code: 'ARGS_INVALID',
      });
   });

   it('searches the embedded documents of a parent', async () => {
      const parent = actors(1)[0];
      const items = Array.from({ length: 3 }, (_, index) =>
         mockDocument(
            {
               documentName: 'Item',
               id: `MOCKITEM${String(index).padStart(8, '0')}`,
               name: `MOCK_Item_${index}`,
               type: 'weapon',
            },
            vi.fn,
         ),
      );
      installWorld({
         documents: [parent],
         embedded: { [parent.uuid]: items },
      }, vi.fn);
      const result = await search({
         documentName: 'Item',
         parentUuid: parent.uuid,
         query: 'item_1',
      });
      expect(result.rows.map((row) => row[1])).toEqual(['MOCK_Item_1']);
      await expect(search({
         documentName: 'Item',
         parentUuid: 'Actor.MOCKMISSING00001',
      })).rejects.toMatchObject({
         code: 'DOC_NOT_FOUND',
      });
      await expect(
         search({
            documentName: 'Item',
            parentUuid: parent.uuid,
            pack: 'mock.actors',
         }),
      ).rejects.toMatchObject({ code: 'ARGS_INVALID' });
   });
});

/**
 * Count the exports made through a set of mocked documents.
 * @param {import('./mockDocuments.js').MockDocument[]} documents - The mocked documents whose exports are counted.
 * @returns {number} The number of times `toCompendium` ran across all of them.
 */
function exportCount(documents) {
   return documents.reduce((sum, document) => sum + document.toCompendium.mock.calls.length, 0);
}

/**
 * Build short-named actors so that many rows fit a page: ids and names are a few bytes.
 * @param {number} count - How many actors.
 * @returns {import('./mockDocuments.js').MockDocument[]} The actors, named in ascending order.
 */
function shortActors(count) {
   return Array.from({ length: count }, (_, index) =>
      mockDocument(
         {
            documentName: 'Actor',
            id: `A${String(index).padStart(5, '0')}`,
            name: `n${String(index).padStart(5, '0')}`,
            type: index % 2 === 0 ? 'player' : 'npc',
            uuid: `A.${index}`,
            source: { system: { rarity: index % 3 === 0 ? 'common' : 'rare' } },
         },
         vi.fn,
      ),
   );
}

/**
 * Page through a search with a cursor until it ends.
 * @param {Record<string, unknown>} args - The search arguments.
 * @returns {Promise<{ uuids: string[], calls: number, cuts: number }>} Every row uuid, the calls and the cut pages.
 */
async function drain(args) {
   /** @type {string[]} Every row uuid. */
   const uuids = [];
   /** @type {string | undefined} The cursor of the previous page. */
   let cursor;
   /** @type {number} The calls made. */
   let calls = 0;
   /** @type {number} The pages that reported a cut. */
   let cuts = 0;
   do {
      const page = await search({
         ...args,
         ...(cursor === undefined ? {} : { cursor }),
      });
      uuids.push(...page.rows.map((row) => row[0]));
      cuts += page.cut === true ? 1 : 0;
      cursor = page.nextCursor;
      calls += 1;
   } while (cursor !== undefined && calls < 200);
   return {
      uuids,
      calls,
      cuts,
   };
}

/**
 * Replace `MessageChannel` with a counting subclass for the duration of a callback.
 * @param {(created: number) => void} onCreate - Called with the running count of channels created.
 * @param {() => Promise<void>} body - The code that runs under the counting class.
 * @returns {Promise<number>} How many channels were created.
 */
async function countYields(onCreate, body) {
   /** @type {typeof MessageChannel} The real class. */
   const Original = globalThis.MessageChannel;
   /** @type {number} The channels created. */
   let created = 0;
   globalThis.MessageChannel = class extends Original {
      constructor() {
         super();
         created += 1;
         onCreate(created);
      }
   };
   try {
      await body();
   } finally {
      globalThis.MessageChannel = Original;
   }
   return created;
}

describe('search_documents work bounds', () => {
   it('reads name, type and folder from the live document and exports nothing for them', async () => {
      const all = shortActors(100);
      installWorld({ documents: all }, vi.fn);
      const typed = await search({
         documentName: 'Actor',
         type: 'npc',
         filters: ['type=npc'],
         query: 'n00',
      });
      expect(typed.total).toBe(50);
      const named = await search({
         documentName: 'Actor',
         filters: ['name=n00007'],
      });
      expect(named.rows.map((row) => row[1])).toEqual(['n00007']);
      const mismatched = await search({
         documentName: 'Actor',
         filters: ['type=npc'],
      });
      expect(mismatched.total).toBe(50);
      expect(exportCount(all)).toBe(0);
   });

   it('exports only the candidates that pass the cheap tests when a filter needs the data', async () => {
      const all = shortActors(100);
      installWorld({ documents: all }, vi.fn);
      const result = await search({
         documentName: 'Actor',
         type: 'npc',
         filters: ['system.rarity=common'],
      });
      expect(result.total).toBe(17);
      expect(exportCount(all)).toBe(50);
   });

   it('exports only the page rows for fields, and a document once for a filter and fields together', async () => {
      const all = shortActors(1000);
      installWorld({ documents: all }, vi.fn);
      await search({
         documentName: 'Actor',
         fields: ['system.rarity'],
         limit: 20,
      });
      expect(exportCount(all)).toBe(20);
      for (const document of all) {
         document.toCompendium.mockClear();
      }
      const both = await search({
         documentName: 'Actor',
         filters: ['system.rarity=common'],
         fields: ['system.rarity'],
         limit: 5,
      });
      expect(both.rows).toHaveLength(5);
      expect(exportCount(all)).toBe(getBudget('SEARCH_EXPORT_MAX').value);
   });

   it('stops after the scan cap, reports cut and scanned, and a cursor resumes to cover every document', async () => {
      /** @type {number} Candidates one call examines. */
      const scanMax = getBudget('SEARCH_SCAN_MAX').value;
      /** @type {number} The largest page, so the drain makes as few calls as it can. */
      const limit = getBudget('SEARCH_MAX_LIMIT').value;
      // One page more than the scan cap is the least that makes the first call stop at the cap. Every call orders the
      // whole collection, so the drain's cost grows with the collection times the calls.
      /** @type {number} How many actors the world holds. */
      const count = scanMax + limit;
      const all = shortActors(count);
      installWorld({ documents: all }, vi.fn);
      const first = await search({
         documentName: 'Actor',
         limit,
      });
      expect(first.cut).toBe(true);
      expect(first.scanned).toBe(scanMax);
      expect(first.total).toBe(scanMax);
      expect(first.nextCursor).toEqual(expect.any(String));
      expect(exportCount(all)).toBe(0);
      const drained = await drain({
         documentName: 'Actor',
         limit,
      });
      expect(drained.cuts).toBeGreaterThan(0);
      expect(new Set(drained.uuids).size).toBe(count);
      expect(drained.uuids).toHaveLength(count);
   });

   it('stops after the export cap, reports cut and resumes to find every match', async () => {
      const all = shortActors(1000);
      installWorld({ documents: all }, vi.fn);
      const exportMax = getBudget('SEARCH_EXPORT_MAX').value;
      const first = await search({
         documentName: 'Actor',
         filters: ['system.rarity=common'],
         limit: 5,
      });
      expect(first.cut).toBe(true);
      expect(first.scanned).toBe(exportMax);
      expect(exportCount(all)).toBe(exportMax);
      expect(first.total).toBe(100);
      const drained = await drain({
         documentName: 'Actor',
         filters: ['system.rarity=common'],
         limit: 80,
      });
      expect(new Set(drained.uuids).size).toBe(334);
      expect(drained.uuids).toHaveLength(334);
   });

   it('yields to the event loop once per batch', async () => {
      installWorld({ documents: shortActors(200) }, vi.fn);
      const created = await countYields(
         () => {},
         async () => {
            await search({ documentName: 'Actor' });
         },
      );
      // 200 documents are ordered and 200 scanned, 25 per batch.
      expect(created).toBe(16);
   });

   it('stops working once its signal aborts and reports SEARCH_ABORTED', async () => {
      const all = shortActors(1000);
      installWorld({ documents: all }, vi.fn);
      const controller = new AbortController();
      // Ordering 1000 documents takes 40 yields; the abort lands on the fifth yield of the scan.
      const created = await countYields(
         (count) => {
            if (count === 45) {
               controller.abort();
            }
         },
         async () => {
            await expect(
               searchDocuments(
                  {
                     documentName: 'Actor',
                     filters: ['system.rarity=common'],
                  },
                  controller.signal,
               ),
            ).rejects.toMatchObject({ code: 'SEARCH_ABORTED' });
         },
      );
      expect(created).toBe(45);
      expect(exportCount(all)).toBeLessThanOrEqual(125);
   });

   it('passes the call signal from the registered handler to the search', async () => {
      const searched = vi.fn(async () => ({
         rows: [],
         total: 0,
      }));
      /** @type {AbortSignal} The signal the handler receives. */
      const signal = new AbortController().signal;
      await searchDocumentsHandler(
         { documentName: 'Actor' },
         {
            core: { searchDocuments: searched },
            signal,
         },
      );
      expect(searched).toHaveBeenCalledWith({ documentName: 'Actor' }, signal);
   });

   it('logs one line naming every best-practice size a call passes, and none at the sizes', async () => {
      /**
       * Run the handler over a stub search and return its log calls.
       * @param {Record<string, unknown>} args - The arguments.
       * @returns {Promise<unknown[][]>} The calls of the log sink.
       */
      async function logged(args) {
         /** @type {ReturnType<typeof vi.fn>} The script log sink. */
         const log = vi.fn();
         await searchDocumentsHandler(args, {
            core: {
               searchDocuments: async () => ({
                  rows: [],
                  total: 0,
               }),
            },
            log,
         });
         return log.mock.calls;
      }
      /**
       * Build arguments that carry each measure at the given excess over its best-practice size.
       * @param {number} over - 0 for exactly the sizes, 1 for one past each.
       * @returns {Record<string, unknown>} The arguments.
       */
      function sized(over) {
         return {
            documentName: 'Actor',
            limit: BEST_PRACTICE.searchLimit + over,
            filters: [
               `system.a=${'v'.repeat(BEST_PRACTICE.filterChars - 'system.a='.length + over)}`,
               ...Array.from({ length: BEST_PRACTICE.filters - 1 + over }, () => 'system.b=1'),
            ],
            fields: [
               `system.${'k'.repeat(BEST_PRACTICE.fieldPathBytes - 'system.'.length + over)}`,
               ...Array.from({ length: BEST_PRACTICE.paths - 1 + over }, () => 'name'),
            ],
            query: 'q'.repeat(BEST_PRACTICE.queryChars + over),
            cursor: 'c'.repeat(BEST_PRACTICE.cursorChars + over),
         };
      }
      expect(await logged(sized(0))).toEqual([]);
      expect(await logged(sized(1))).toEqual([
         [
            [
               `Wiretap | search_documents: ${BEST_PRACTICE.searchLimit + 1} results per page, over the ` +
                  `${BEST_PRACTICE.searchLimit} best-practice size`,
               `${BEST_PRACTICE.filters + 1} filters in one call, over the ${BEST_PRACTICE.filters} best-practice size`,
               `${BEST_PRACTICE.filterChars + 1} characters in one filter, over the ${BEST_PRACTICE.filterChars} ` +
                  'best-practice size',
               `${BEST_PRACTICE.paths + 1} fields in one call, over the ${BEST_PRACTICE.paths} best-practice size`,
               `${BEST_PRACTICE.fieldPathBytes + 1} bytes in one field path, over the ` +
                  `${BEST_PRACTICE.fieldPathBytes} best-practice size`,
               `${BEST_PRACTICE.queryChars + 1} characters in the query, over the ${BEST_PRACTICE.queryChars} ` +
                  'best-practice size',
               `${BEST_PRACTICE.cursorChars + 1} characters in the cursor, over the ${BEST_PRACTICE.cursorChars} ` +
                  'best-practice size',
            ].join('; '),
         ],
      ]);
   });
});

describe('search_documents compendium index', () => {
   /** @type {{ documentName: string, pack: string }} The scope shared by the searches. */
   const scope = {
      documentName: 'Actor',
      pack: 'mock.actors',
   };

   it('asks the index for at most 5 distinct short paths', async () => {
      installWorld({ packs: { 'mock.actors': actors(2) } }, vi.fn);
      await search({
         ...scope,
         filters: [
            'system.rarity=common',
            'system.rarity=rare',
         ],
         fields: [
            'system.rarity',
            'system.level',
            'system.nested.flag',
            'img',
            'sort',
         ],
      });
      expect(globalThis.lastIndexFields.sort()).toEqual([
         'img',
         'sort',
         'system.level',
         'system.nested.flag',
         'system.rarity',
      ]);
   });

   it('refuses a sixth distinct path, a path of four segments and a whole subtree before the index', async () => {
      installWorld({ packs: { 'mock.actors': actors(2) } }, vi.fn);
      for (const extra of [
         {
            fields: [
               'a',
               'b',
               'c',
               'd',
               'e',
               'f',
            ],
         },
         { fields: ['system.a.b.c'] },
         { fields: ['system'] },
         { filters: ['items=x'] },
         { fields: ['flags'] },
      ]) {
         await expect(search({
            ...scope,
            ...extra,
         })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      }
      expect(globalThis.lastIndexFields).toBeUndefined();
      // The same paths are ordinary for a world search, which reads live documents.
      installWorld({ documents: actors(2) }, vi.fn);
      await expect(search({
         documentName: 'Actor',
         fields: ['system.a.b.c'],
      })).resolves.toBeDefined();
   });
});

describe('search_documents compendium secrets and cursor size', () => {
   it('refuses an index path with a secret-named segment, for fields and filters', async () => {
      installWorld({ packs: { 'mock.actors': actors(2) } }, vi.fn);
      for (const extra of [
         { fields: ['flags.m.apiKey'] },
         { filters: ['flags.m.password=x'] },
         { fields: ['system.clientSecret'] },
         { filters: ['flags.token.value=1'] },
      ]) {
         await expect(search({ documentName: 'Actor', pack: 'mock.actors', ...extra })).rejects.toMatchObject({
            code: 'PATH_EXCLUDED',
         });
      }
      expect(globalThis.lastIndexFields).toBeUndefined();
      await expect(
         search({ documentName: 'Actor', pack: 'mock.actors', fields: ['flags.m.fine'] }),
      ).resolves.toBeDefined();
   });

   it('issues a cursor within the best-practice cursor size for the worst-case name and uuid', async () => {
      const worst = Array.from({ length: 2 }, (_, index) =>
         mockDocument(
            {
               documentName: 'Actor',
               id: `MOCKWORST${String(index).padStart(7, '0')}`,
               name: '\u0001'.repeat(60),
               uuid: `Compendium.${'s'.repeat(60)}.${'p'.repeat(60)}.Actor.${index}`,
            },
            vi.fn,
         ),
      );
      installWorld({ documents: worst }, vi.fn);
      // A cursor the tool issues never draws the size warning when it is passed back.
      const max = BEST_PRACTICE.cursorChars;
      const first = await search({ documentName: 'Actor', limit: 1 });
      expect(first.nextCursor.length).toBeLessThanOrEqual(max);
      const second = await search({ documentName: 'Actor', limit: 1, cursor: first.nextCursor });
      expect(second.rows).toHaveLength(1);
      expect(second.rows[0][0]).not.toBe(first.rows[0][0]);
   });
});

describe('search_documents row size', () => {
   /** @type {string[]} Twenty field paths of 59 bytes each. */
   const fields = Array.from(
      { length: 20 },
      (_, field) => `system.${'k'.repeat(50)}${String(field).padStart(2, '0')}`,
   );

   /**
    * Build an actor with 20 long system fields whose values expand when serialized (control characters).
    * @param {number} index - The actor number.
    * @returns {import('./mockDocuments.js').MockDocument} The actor with its 20 expanding system fields.
    */
   function heavyActor(index) {
      /** @type {Record<string, string>} The system fields. */
      const system = {};
      for (const path of fields) {
         system[path.slice('system.'.length)] = '\u0001'.repeat(64);
      }
      return mockDocument(
         {
            documentName: 'Actor',
            id: `MOCKHEAVY${String(index).padStart(7, '0')}`,
            name: `MOCK_Heavy_${index}`,
            type: 'npc',
            source: { system },
         },
         vi.fn,
      );
   }

   it('degrades a lone row whose fields overflow the page to its uuid, name and type', async () => {
      installWorld({ documents: [heavyActor(0)] }, vi.fn);
      const result = await search({
         documentName: 'Actor',
         fields,
      });
      expect(result.rows).toEqual([
         [
            'Actor.MOCKHEAVY0000000',
            'MOCK_Heavy_0',
            'npc',
         ],
      ]);
      expect(result.fieldsDropped).toBe(true);
      expect(ENCODER.encode(JSON.stringify(result)).length).toBeLessThanOrEqual(
         getBudget('SEARCH_PAGE_MAX_BYTES').value,
      );
   });

   it('pages through oversized rows without losing one and keeps every page in budget', async () => {
      installWorld({ documents: [
         0,
         1,
         2,
      ].map(heavyActor) }, vi.fn);
      const seen = [];
      let cursor;
      do {
         const page = await search({
            documentName: 'Actor',
            fields,
            ...(cursor === undefined ? {} : { cursor }),
         });
         expect(ENCODER.encode(JSON.stringify(page)).length).toBeLessThanOrEqual(
            getBudget('SEARCH_PAGE_MAX_BYTES').value,
         );
         seen.push(...page.rows.map((row) => row[0]));
         cursor = page.nextCursor;
      } while (cursor !== undefined);
      expect(seen).toHaveLength(3);
   });

   it('reads a field path longer than the best-practice size, and the page stays within its budget', async () => {
      installWorld({ documents: actors(1) }, vi.fn);
      const page = await searchDocuments({
         documentName: 'Actor',
         fields: [`system.${'k'.repeat(getBudget('SEARCH_FIELD_PATH_MAX_BYTES').value)}`],
      });
      expect(page.total).toBe(1);
      expect(ENCODER.encode(JSON.stringify(page)).length).toBeLessThanOrEqual(getBudget('SEARCH_PAGE_MAX_BYTES').value);
   });

   it('refuses a field path past the path byte protection with a message that says so', async () => {
      installWorld({ documents: actors(1) }, vi.fn);
      await expect(
         searchDocuments({
            documentName: 'Actor',
            fields: [`system.${'k'.repeat(getBudget('PATH_BYTES_MAX').value)}`],
         }),
      ).rejects.toMatchObject({
         code: 'PATH_LIMIT',
         message: expect.stringContaining(String(getBudget('PATH_BYTES_MAX').value)),
      });
   });
});

describe('search_documents: the partial notice', () => {
   it('marks the page partial when an export it read left part of a document out', async () => {
      /** @type {Record<string, unknown>} A subtree nested deeper than the redaction walk enters. */
      let deep = { leaf: 1 };
      for (let level = 0; level < 30; level += 1) {
         deep = { next: deep };
      }
      installWorld(
         {
            documents: actors(3, (index) => (index === 1
               ? {
                  source: {
                     system: {
                        level: index,
                        deep,
                     },
                  },
               }
               : {})),
         },
         vi.fn,
      );
      expect((await search({
         documentName: 'Actor',
         fields: ['system.level'],
      })).partial).toBe(true);
      expect((await search({ documentName: 'Actor' })).partial).toBeUndefined();
   });
});

/**
 * The pattern of the one warning line a refusal at a kept limit writes:
 * `<prefix> | <budget name>: <measured value> past the <limit> limit; <what was refused>`, with the prefix
 * `Wiretap` in the GM client and `Wiretap sidecar` in the sidecar. The text after the semicolon is free but must
 * echo no caller text.
 * @param {string} prefix - `Wiretap` in the GM client, `Wiretap sidecar` in the sidecar.
 * @param {string} budget - The budget name of the limit.
 * @param {number} value - The measured value that passed the limit.
 * @param {number} limit - The bound the value passed.
 * @returns {RegExp} The pattern of the whole line.
 */
function limitWarning(prefix, budget, value, limit) {
   return new RegExp(`^${prefix} \\| ${budget}: ${value} past the ${limit} limit; \\S.*$`);
}

/** @type {string} A 17-segment path, one past `PATH_SEGMENTS_MAX`; its segment text must not reach the log. */
const SEGMENTS_PATH = [
   'system',
   ...Array(16).fill('MOCKSEG'),
].join('.');

/** @type {string} A path of 607 UTF-8 bytes in 307 characters, past `PATH_BYTES_MAX` but within every `maxLength`. */
const BYTES_PATH = `system.${'é'.repeat(300)}`;

describe('search_documents: the path limit warnings', () => {
   it.each([
      [
         'PATH_SEGMENTS_MAX',
         SEGMENTS_PATH,
         17,
         'A path may have at most 16 segments.',
      ],
      [
         'PATH_BYTES_MAX',
         BYTES_PATH,
         607,
         'A path may be at most 512 bytes.',
      ],
   ])('warns with %s, the measured value and the limit when a field path is refused', async (
      budget,
      path,
      value,
      message,
   ) => {
      installWorld({ documents: actors(1) }, vi.fn);
      /** @type {string[]} The registry's log lines. */
      const lines = [];
      const registry = createScriptRegistry({ log: (line) => lines.push(line) });
      registerShippedScripts(registry);
      lines.length = 0;
      await expect(
         createCallTool({ registry })({
            name: 'search_documents',
            arguments: {
               documentName: 'Actor',
               fields: [path],
            },
         }),
      ).rejects.toMatchObject({
         code: 'PATH_LIMIT',
         message,
      });
      /** @type {string[]} The lines that name the budget. */
      const warnings = lines.filter((line) => line.includes(budget));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatch(limitWarning('Wiretap', budget, value, getBudget(budget).value));
      expect(warnings[0]).not.toContain('MOCKSEG');
      expect(warnings[0]).not.toContain('é');
   });
});

/**
 * Build actors named `MOCK_Value_<index>` whose stored data holds the given extra fields.
 * @param {Array<Record<string, unknown>>} sources - The extra stored fields of each actor, in name order.
 * @returns {import('./mockDocuments.js').MockDocument[]} The actors, uuids `Actor.MOCKVALUE000000<index>`.
 */
function valuedActors(sources) {
   return sources.map((source, index) =>
      mockDocument(
         {
            documentName: 'Actor',
            id: `MOCKVALUE${String(index).padStart(7, '0')}`,
            name: `MOCK_Value_${String(index).padStart(3, '0')}`,
            type: 'npc',
            source,
         },
         vi.fn,
      ),
   );
}

/**
 * Build pattern matchers that run each pattern in-process instead of in a worker, recording each one made.
 * @param {boolean} [timedOut] - When true, every test answers `null`, as a worker past its time limit does.
 * @returns {{ createPatternMatcher: import('vitest').Mock, matchers: Array<{ test: import('vitest').Mock,
 * close: import('vitest').Mock }> }} The injected factory and the matchers it made.
 */
function inProcessMatchers(timedOut = false) {
   /** @type {Array<{ test: import('vitest').Mock, close: import('vitest').Mock }>} Every matcher made. */
   const matchers = [];
   /** @type {import('vitest').Mock} The factory, called with the pattern body, the worker deps and the flags. */
   const createPatternMatcher = vi.fn((body, workerDeps, flags = 'i') => {
      /** @type {RegExp} The compiled pattern. */
      const pattern = new RegExp(body, flags);
      /** @type {{ test: import('vitest').Mock, close: import('vitest').Mock }} One in-process matcher. */
      const matcher = {
         test: vi.fn(async (values) => (timedOut ? null : values.map((value) => pattern.test(String(value))))),
         close: vi.fn(),
      };
      matchers.push(matcher);
      return matcher;
   });
   return {
      createPatternMatcher,
      matchers,
   };
}

/**
 * The names of a page's rows.
 * @param {{ rows: unknown[][] }} page - A search page.
 * @returns {string[]} The row names, in order.
 */
function names(page) {
   return page.rows.map((row) => row[1]);
}

describe('search_documents filter operators', () => {
   it('filters by a number range', async () => {
      installWorld({ documents: valuedActors([
         50,
         100,
         250,
         500,
         900,
         '300',
      ].map((price) => ({ flags: { world: { price } } }))) }, vi.fn);
      const result = await search({
         documentName: 'Actor',
         filters: [
            'flags.world.price>=100',
            'flags.world.price<=500',
         ],
      });
      // The text '300' is not a number, so a number comparison never matches it.
      expect(names(result)).toEqual([
         'MOCK_Value_001',
         'MOCK_Value_002',
         'MOCK_Value_003',
      ]);
      expect(result.total).toBe(3);
   });

   it('matches a pattern filter in the pattern worker with its flags', async () => {
      installWorld({ documents: valuedActors([
         { system: { kind: 'Goblin' } },
         { system: { kind: 'goblin chief' } },
         { system: { kind: 'Orc' } },
         {},
      ]) }, vi.fn);
      const deps = inProcessMatchers();
      const ignoring = await searchDocuments(
         {
            documentName: 'Actor',
            filters: ['system.kind~/^gob/i'],
         },
         undefined,
         deps,
      );
      expect(deps.createPatternMatcher).toHaveBeenCalledWith('^gob', expect.anything(), 'i');
      expect(names(ignoring)).toEqual([
         'MOCK_Value_000',
         'MOCK_Value_001',
      ]);
      const exact = await searchDocuments(
         {
            documentName: 'Actor',
            filters: ['system.kind~/^gob/'],
         },
         undefined,
         deps,
      );
      expect(deps.createPatternMatcher).toHaveBeenLastCalledWith('^gob', expect.anything(), '');
      expect(names(exact)).toEqual(['MOCK_Value_001']);
      expect(deps.matchers.every((matcher) => matcher.close.mock.calls.length > 0)).toBe(true);
   });

   it('!~ leaves out the matches and never matches a missing value', async () => {
      installWorld({ documents: valuedActors([
         { system: { kind: 'Goblin' } },
         { system: { kind: 'Orc' } },
         {},
         { system: { kind: { nested: 'Troll' } } },
      ]) }, vi.fn);
      const deps = inProcessMatchers();
      const result = await searchDocuments(
         {
            documentName: 'Actor',
            filters: ['system.kind!~/^gob/i'],
         },
         undefined,
         deps,
      );
      expect(names(result)).toEqual(['MOCK_Value_001']);
   });

   it('refuses with PATTERN_TIMEOUT when the pattern tests pass 5,000 ms, naming the limit', async () => {
      installWorld({ documents: valuedActors([
         { system: { kind: 'Goblin' } },
         { system: { kind: 'Orc' } },
      ]) }, vi.fn);
      const timedOut = inProcessMatchers(true);
      /** @type {import('~/bridge/scripts/search.js').SearchParams} A search with one pattern filter. */
      const params = {
         documentName: 'Actor',
         filters: ['system.kind~/^gob/i'],
      };
      await expect(searchDocuments(params, undefined, timedOut)).rejects.toMatchObject({
         code: 'PATTERN_TIMEOUT',
         message: expect.stringContaining('5000'),
         limit: {
            budget: 'FILTER_PATTERN_TIME_MAX_MS',
            limit: 5000,
         },
      });
      expect(timedOut.matchers.every((matcher) => matcher.close.mock.calls.length > 0)).toBe(true);
   });
});

describe('search_documents sort', () => {
   it('sorts by a number path ascending and descending, missing last, ties by uuid', async () => {
      installWorld({ documents: valuedActors([
         5,
         1,
         undefined,
         5,
         3,
      ].map((level) => (level === undefined ? {} : { system: { level } }))) }, vi.fn);
      const ascending = await search({
         documentName: 'Actor',
         sort: {
            path: 'system.level',
            direction: 'asc',
         },
      });
      expect(names(ascending)).toEqual([
         'MOCK_Value_001',
         'MOCK_Value_004',
         'MOCK_Value_000',
         'MOCK_Value_003',
         'MOCK_Value_002',
      ]);
      const descending = await search({
         documentName: 'Actor',
         sort: {
            path: 'system.level',
            direction: 'desc',
         },
      });
      expect(names(descending)).toEqual([
         'MOCK_Value_000',
         'MOCK_Value_003',
         'MOCK_Value_004',
         'MOCK_Value_001',
         'MOCK_Value_002',
      ]);
      expect(descending.total).toBe(5);
   });

   it('pages a sorted search with a stable cursor', async () => {
      /** @type {number[]} Thirty levels with many ties. */
      const levels = Array.from({ length: 30 }, (_, index) => (index * 7) % 10);
      const all = valuedActors(levels.map((level) => ({ system: { level } })));
      installWorld({ documents: all }, vi.fn);
      /** @type {string[]} The uuids by level, highest first, ties by uuid. */
      const expected = all
         .map((actor, index) => ({
            uuid: actor.uuid,
            level: levels[index],
         }))
         .sort((a, b) => b.level - a.level || (a.uuid < b.uuid ? -1 : 1))
         .map((entry) => entry.uuid);
      /** @type {string[]} Every row uuid, page after page. */
      const seen = [];
      /** @type {string | undefined} The cursor of the previous page. */
      let cursor;
      /** @type {number} The pages read. */
      let pages = 0;
      do {
         const page = await search({
            documentName: 'Actor',
            limit: 10,
            sort: {
               path: 'system.level',
               direction: 'desc',
            },
            ...(cursor === undefined ? {} : { cursor }),
         });
         seen.push(...page.rows.map((row) => row[0]));
         cursor = page.nextCursor;
         pages += 1;
      } while (cursor !== undefined && pages < 10);
      expect(pages).toBe(3);
      expect(seen).toEqual(expected);
      expect(new Set(seen).size).toBe(30);
   });

   it('keeps a sorted cursor stable when documents are added and removed around it between pages', async () => {
      /** @type {number[]} Thirty levels, each level three times. */
      const levels = Array.from({ length: 30 }, (_, index) => (index * 7) % 10);
      const all = valuedActors(levels.map((level) => ({ system: { level } })));
      installWorld({ documents: all }, vi.fn);
      /** @type {{ path: string, direction: string }} Highest level first, ties by uuid. */
      const sort = {
         path: 'system.level',
         direction: 'desc',
      };
      const first = await search({
         documentName: 'Actor',
         limit: 10,
         sort,
      });
      /** @type {string[]} The uuids of the first page: levels 9, 8 and 7, then the first level 6 by uuid. */
      const firstUuids = first.rows.map((row) => row[0]);
      expect(firstUuids.at(-1)).toBe('Actor.MOCKVALUE0000008');
      /** @type {object[]} Two new actors that sort before the cursor: a higher level, and a tie with a lower uuid. */
      const added = [
         {
            id: 'MOCKADDED0000001',
            level: 9,
         },
         {
            id: 'MOCKADDED0000002',
            level: 6,
         },
      ].map(({ id, level }) => mockDocument(
         {
            documentName: 'Actor',
            id,
            name: `MOCK_Added_${level}`,
            type: 'npc',
            source: { system: { level } },
         },
         vi.fn,
      ));
      /** @type {string} An actor past the cursor (level 0) that is removed before the next page. */
      const removed = 'Actor.MOCKVALUE0000010';
      /** @type {object[]} The actors that remain. */
      const surviving = all.filter((actor) => actor.uuid !== removed);
      installWorld({ documents: [
         ...surviving,
         ...added,
      ] }, vi.fn);
      /** @type {string[]} The surviving original uuids by level, highest first, ties by uuid. */
      const expected = all
         .map((actor, index) => ({
            uuid: actor.uuid,
            level: levels[index],
         }))
         .filter((entry) => entry.uuid !== removed)
         .sort((a, b) => b.level - a.level || (a.uuid < b.uuid ? -1 : 1))
         .map((entry) => entry.uuid);
      /** @type {string[]} Every row uuid, page after page. */
      const seen = [...firstUuids];
      /** @type {string | undefined} The cursor of the previous page. */
      let cursor = first.nextCursor;
      /** @type {number} The pages read after the first. */
      let pages = 0;
      while (cursor !== undefined && pages < 10) {
         const page = await search({
            documentName: 'Actor',
            limit: 10,
            sort,
            cursor,
         });
         seen.push(...page.rows.map((row) => row[0]));
         cursor = page.nextCursor;
         pages += 1;
      }
      expect(seen).toEqual(expected);
      expect(new Set(seen).size).toBe(29);
   });

   it('refuses a cursor made for another sort with CURSOR_INVALID', async () => {
      installWorld({ documents: valuedActors([
         3,
         1,
         2,
         5,
         4,
      ].map((level) => ({
         system: {
            level,
            other: level,
         },
      }))) }, vi.fn);
      /** @type {{ path: string, direction: 'asc' | 'desc' }} The sort the cursor is made for. */
      const sort = {
         path: 'system.level',
         direction: 'asc',
      };
      const sorted = await search({
         documentName: 'Actor',
         limit: 2,
         sort,
      });
      expect(sorted.nextCursor).toEqual(expect.any(String));
      const unsorted = await search({
         documentName: 'Actor',
         limit: 2,
      });
      for (const args of [
         {
            cursor: sorted.nextCursor,
            sort: {
               ...sort,
               direction: 'desc',
            },
         },
         {
            cursor: sorted.nextCursor,
            sort: {
               ...sort,
               path: 'system.other',
            },
         },
         { cursor: sorted.nextCursor },
         {
            cursor: unsorted.nextCursor,
            sort,
         },
      ]) {
         await expect(search({
            documentName: 'Actor',
            limit: 2,
            ...args,
         })).rejects.toMatchObject({ code: 'CURSOR_INVALID' });
      }
   });

   /**
    * Build actors whose names and levels rise together, so a call capped by name order examines the lowest levels.
    * @param {number} count - How many actors.
    * @returns {import('./mockDocuments.js').MockDocument[]} The actors `A.0` to `A.<count - 1>`, at levels 0 to
    * count - 1.
    */
   function levelledActors(count) {
      return Array.from({ length: count }, (_, index) =>
         mockDocument(
            {
               documentName: 'Actor',
               id: `L${String(index).padStart(5, '0')}`,
               name: `n${String(index).padStart(5, '0')}`,
               uuid: `A.${index}`,
               source: { system: { level: index } },
            },
            vi.fn,
         ),
      );
   }

   it.each([
      [
         'SEARCH_SCAN_MAX',
         'name',
         'scan cap',
         'Filters do not shorten the scan: set parentUuid, parentType or pack',
      ],
      [
         'SEARCH_EXPORT_MAX',
         'system.level',
         'export cap',
         'Narrow type or query (they pick what is exported)',
      ],
   ])('refuses a sorted call that %s would cut (sort by %s), saying why and naming fullSort and timeoutMs', async (
      budget,
      path,
      capName,
      advice,
   ) => {
      // A name sort reads the live document and exports nothing, so only the scan cap stops it; a system sort exports
      // every candidate, so the export cap stops it first.
      /** @type {number} The cap the call reaches. */
      const cap = getBudget(budget).value;
      installWorld({ documents: levelledActors(cap + 10) }, vi.fn);
      /** @type {any} The refusal. */
      const error = await search({
         documentName: 'Actor',
         limit: 5,
         sort: {
            path,
            direction: 'desc',
         },
      }).catch((caught) => caught);
      expect(error.code).toBe('SORT_INCOMPLETE');
      expect(error.message).toContain(`${capName} after ${cap} documents`);
      expect(error.message).toContain('nothing was returned');
      expect(error.message).toContain(advice);
      expect(error.message).toContain('fullSort');
      expect(error.message).toContain('timeoutMs');
      expect(ENCODER.encode(error.message).length).toBeLessThanOrEqual(256);
   });

   it('reads every candidate with fullSort, returns the exact top rows and warns how many it read', async () => {
      /** @type {number} More actors than the scan cap. */
      const count = getBudget('SEARCH_SCAN_MAX').value + 10;
      installWorld({ documents: levelledActors(count) }, vi.fn);
      const result = await search({
         documentName: 'Actor',
         limit: 5,
         fullSort: true,
         sort: {
            path: 'system.level',
            direction: 'desc',
         },
      });
      expect(result.rows.map((row) => row[0])).toEqual(
         Array.from({ length: 5 }, (_, offset) => `A.${count - 1 - offset}`),
      );
      expect(result.total).toBe(count);
      expect(result.cut).toBeUndefined();
      expect(result.warnings).toEqual([
         `fullSort read all ${count} documents with no scan or export cap; it can be slow on a large collection.`,
      ]);
      expect(Object.keys(result)[0]).toBe('warnings');
      // The next page, also with fullSort, goes on in the exact order.
      const next = await search({
         documentName: 'Actor',
         limit: 5,
         fullSort: true,
         cursor: result.nextCursor,
         sort: {
            path: 'system.level',
            direction: 'desc',
         },
      });
      expect(next.rows.map((row) => row[0])).toEqual(
         Array.from({ length: 5 }, (_, offset) => `A.${count - 6 - offset}`),
      );
   });

   it('answers a sorted call under the caps as before, with no warning', async () => {
      installWorld({ documents: levelledActors(4) }, vi.fn);
      await expect(search({
         documentName: 'Actor',
         limit: 2,
         sort: {
            path: 'system.level',
            direction: 'desc',
         },
      })).resolves.toEqual({
         rows: [
            [
               'A.3',
               'n00003',
               '',
            ],
            [
               'A.2',
               'n00002',
               '',
            ],
         ],
         total: 4,
         nextCursor: expect.any(String),
      });
   });

   it('ignores fullSort on an unsorted call, which is cut and resumes as before', async () => {
      /** @type {number} Candidates one call examines. */
      const scanMax = getBudget('SEARCH_SCAN_MAX').value;
      installWorld({ documents: levelledActors(scanMax + 10) }, vi.fn);
      const result = await search({
         documentName: 'Actor',
         limit: 5,
         fullSort: true,
      });
      expect(result.cut).toBe(true);
      expect(result.scanned).toBe(scanMax);
      expect(result.warnings).toBeUndefined();
      expect(result.nextCursor).toEqual(expect.any(String));
   });

   it('counts the sort path among the pack index paths', async () => {
      installWorld({ packs: { 'mock.actors': actors(3) } }, vi.fn);
      /** @type {string[]} Four distinct field paths. */
      const fields = [
         'system.rarity',
         'system.notes',
         'img',
         'sort',
      ];
      const result = await search({
         documentName: 'Actor',
         pack: 'mock.actors',
         fields,
         sort: {
            path: 'system.level',
            direction: 'desc',
         },
      });
      expect([...globalThis.lastIndexFields].sort()).toEqual([
         ...fields,
         'system.level',
      ].sort());
      expect(names(result)).toEqual([
         'MOCK_Actor_002',
         'MOCK_Actor_001',
         'MOCK_Actor_000',
      ]);
      delete globalThis.lastIndexFields;
      await expect(search({
         documentName: 'Actor',
         pack: 'mock.actors',
         fields: [
            ...fields,
            'system.nested.flag',
         ],
         sort: {
            path: 'system.level',
            direction: 'desc',
         },
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(globalThis.lastIndexFields).toBeUndefined();
   });
});

/**
 * Install a world of actors that each hold items, and the document class metadata that says an Actor embeds Items.
 * @param {number} parents - How many actors.
 * @param {number} each - How many items each actor holds.
 * @returns {{ parents: import('./mockDocuments.js').MockDocument[], items: import('./mockDocuments.js').MockDocument[] }}
 * The actors and every item, the items with their embedded uuids `Actor.<id>.Item.<id>`.
 */
function installParents(parents, each) {
   /** @type {import('./mockDocuments.js').MockDocument[]} The actors. */
   const owners = actors(parents);
   /** @type {Record<string, import('./mockDocuments.js').MockDocument[]>} The items of each actor by its uuid. */
   const embedded = {};
   /** @type {import('./mockDocuments.js').MockDocument[]} Every item. */
   const items = [];
   owners.forEach((owner, parent) => {
      embedded[owner.uuid] = Array.from({ length: each }, (_, index) => {
         /** @type {string} The 16-character item id. */
         const id = `MOCKIT${parent}${String(index).padStart(9, '0')}`;
         return mockDocument(
            {
               documentName: 'Item',
               id,
               name: `MOCK_Item_${parent}_${String(index).padStart(4, '0')}`,
               type: 'weapon',
               uuid: `${owner.uuid}.Item.${id}`,
            },
            vi.fn,
         );
      });
      items.push(...embedded[owner.uuid]);
   });
   installWorld({
      documents: owners,
      embedded,
   }, vi.fn);
   globalThis.CONFIG = {
      Actor: { documentClass: { metadata: { embedded: {
         ActiveEffect: 'effects',
         Item: 'items',
      } } } },
      Item: { documentClass: { metadata: { embedded: { ActiveEffect: 'effects' } } } },
   };
   return {
      parents: owners,
      items,
   };
}

describe('search_documents across parents', () => {
   it('searches an embedded class across every parent of parentType', async () => {
      const { items } = installParents(3, 2);
      const result = await search({
         documentName: 'Item',
         parentType: 'Actor',
      });
      expect(result.total).toBe(6);
      expect(result.rows.map((row) => row[0])).toEqual(items.map((item) => item.uuid));
      expect(result.rows.every((row) => /^Actor\.MOCKACTOR\d{7}\.Item\.MOCKIT\d{10}$/.test(row[0]))).toBe(true);
      const named = await search({
         documentName: 'Item',
         parentType: 'Actor',
         query: 'item_1_',
      });
      expect(names(named)).toEqual([
         'MOCK_Item_1_0000',
         'MOCK_Item_1_0001',
      ]);
   });

   it('refuses parentType with parentUuid or with pack, and a parentType that does not embed the class', async () => {
      const { parents } = installParents(1, 2);
      await expect(searchDocuments({
         documentName: 'Item',
         parentType: 'Actor',
         parentUuid: parents[0].uuid,
      })).rejects.toMatchObject({
         code: 'ARGS_INVALID',
         message: expect.stringContaining('parentType'),
      });
      await expect(searchDocuments({
         documentName: 'Actor',
         parentType: 'Actor',
         pack: 'mock.actors',
      })).rejects.toMatchObject({
         code: 'ARGS_INVALID',
         message: expect.stringContaining('parentType'),
      });
      await expect(searchDocuments({
         documentName: 'Item',
         parentType: 'Item',
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
   });

   it('keeps the scan cap across parents and says cut', async () => {
      /** @type {number} Candidates one call examines. */
      const scanMax = getBudget('SEARCH_SCAN_MAX').value;
      /** @type {number} Items per actor, so three actors together hold more than the cap. */
      const each = Math.ceil((scanMax + 1) / 3);
      installParents(3, each);
      const result = await search({
         documentName: 'Item',
         parentType: 'Actor',
         limit: 5,
      });
      expect(result.cut).toBe(true);
      expect(result.scanned).toBe(scanMax);
      expect(result.total).toBe(scanMax);
      expect(result.nextCursor).toEqual(expect.any(String));
   });
});

describe('search_documents sort and parentType definition', () => {
   it('declares sort and parentType', () => {
      expect(searchDocumentsDefinition.inputSchema.properties.sort.properties.direction.enum).toEqual([
         'asc',
         'desc',
      ]);
      expect(searchDocumentsDefinition.inputSchema.properties.parentType).toEqual({ type: 'string' });
   });
});

describe('search_documents time limit', () => {
   afterEach(() => {
      vi.useRealTimers();
   });

   /**
    * Start a search of a compendium whose index never loads and return its pending outcome.
    * @param {Record<string, unknown>} args - More arguments, such as `timeoutMs`.
    * @returns {{ settled: () => any }} Reads the call's rejection once it settles, or undefined while it runs.
    */
   function hangingSearch(args) {
      installWorld({ packs: { 'mock.actors': actors(1) } }, vi.fn);
      /** @type {(id: string) => any} The mock world's pack lookup. */
      const get = globalThis.game.packs.get;
      globalThis.game.packs.get = (id) => ({
         ...get(id),
         getIndex: () => new Promise(() => {}),
      });
      /** @type {any} The call's rejection once it settles. */
      let outcome;
      search({
         documentName: 'Actor',
         pack: 'mock.actors',
         ...args,
      }).catch((error) => {
         outcome = error;
      });
      return { settled: () => outcome };
   }

   it('runs under the call\'s timeoutMs', async () => {
      vi.useFakeTimers();
      const call = hangingSearch({ timeoutMs: 20_000 });
      await vi.advanceTimersByTimeAsync(19_999);
      expect(call.settled()).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(call.settled()?.code).toBe('SCRIPT_TIMEOUT');
      expect(call.settled().message).toContain('20 s');
   });

   it('runs under 8 s when timeoutMs is absent', async () => {
      vi.useFakeTimers();
      const call = hangingSearch({});
      await vi.advanceTimersByTimeAsync(7999);
      expect(call.settled()).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(call.settled()?.code).toBe('SCRIPT_TIMEOUT');
   });

   it('declares fullSort and the shared timeoutMs argument with the bounds of update_matching', () => {
      /** @type {Record<string, any>} The declared arguments. */
      const properties = searchDocumentsDefinition.inputSchema.properties;
      expect(properties.fullSort).toMatchObject({ type: 'boolean' });
      expect(properties.fullSort.description).toContain('slow');
      expect(properties.timeoutMs).toEqual({
         type: 'integer',
         minimum: 1,
         maximum: 2 ** 31 - 1 - 2000,
      });
   });
});
