// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { compileSchema } from '../../shared/schemaValidate.js';
import { definitionBytes, validateScriptDefinition } from '../../shared/scripts.js';
import { inspectSkill, validateSkillEntry } from '../../shared/skills.js';
import { createSpellHandler, createSpellTool, mapSpell } from '../../examples/spell-text-plugin/spellTool.js';
import { spellCardHandler, spellCardTool } from '../../examples/spell-text-plugin/spellCardTool.js';
import { ImageResult } from '../../src/bridge/scripts/imageResult.js';
import { shape } from '../../src/bridge/scripts/shape.js';

/**
 * @type {Record<string, unknown>} The example tool as Wiretap registers it: full name, module id and default result.
 */
const full = {
   ...createSpellTool,
   name: 'wiretap-example-spells__create_spell',
   moduleId: 'wiretap-example-spells',
   result: { budgetBytes: 2000 },
};

describe('the example spell-text plugin', () => {
   afterEach(() => {
      delete globalThis.Hooks;
      delete globalThis.fromUuid;
      vi.resetModules();
      vi.restoreAllMocks();
   });

   it('follows every guideline: no warning on the plugin route', () => {
      /** @type {ReturnType<typeof validateScriptDefinition>} The validator outcome. */
      const validated = validateScriptDefinition(full, 'plugin');
      expect(validated.ok).toBe(true);
      expect(validated.warnings).toEqual([]);
      /** @type {ReturnType<typeof compileSchema>} The compile outcome. */
      const compiled = compileSchema(full.inputSchema, { source: 'plugin' });
      expect(compiled.warnings).toEqual([]);
      expect(definitionBytes(full.name, full.description, compiled.listed)).toBeLessThanOrEqual(800);
      expect(full.description.length).toBeLessThanOrEqual(160);
   });

   it('maps the parsed fields deterministically', () => {
      expect(
         mapSpell({
            name: 'MOCK Spark',
            itemType: 'spell',
            level: 1,
            school: 'MOCK school',
            components: [
               'V',
               'S',
            ],
            text: 'MOCK text.',
         }),
      ).toEqual({
         name: 'MOCK Spark',
         type: 'spell',
         system: {
            level: 1,
            school: 'MOCK school',
            components: [
               'V',
               'S',
            ],
            description: 'MOCK text.',
         },
      });
   });

   it('previews with dryRun first and creates only after the preview succeeds', async () => {
      /** @type {import('vitest').Mock} The core create, answering a preview row or a created row. */
      const createDocuments = vi.fn(async (params) => [
         {
            uuid: params.dryRun ? null : 'Item.MOCKITEM00000001',
            name: 'MOCK Spark',
            type: 'spell',
         },
      ]);
      /** @type {Record<string, unknown>} The parsed arguments. */
      const args = {
         name: 'MOCK Spark',
         itemType: 'spell',
         text: 'MOCK text.',
      };
      /** @type {unknown} The handler's answer. */
      const rows = await createSpellHandler(args, { core: { createDocuments } });
      expect(createDocuments.mock.calls).toEqual([
         [
            {
               documentName: 'Item',
               data: [mapSpell(args)],
               dryRun: true,
            },
         ],
         [
            {
               documentName: 'Item',
               data: [mapSpell(args)],
            },
         ],
      ]);
      expect(rows[0].uuid).toBe('Item.MOCKITEM00000001');
   });

   it('creates nothing when the preview fails', async () => {
      /** @type {import('vitest').Mock} The core create, refusing every call. */
      const createDocuments = vi.fn(async () => {
         throw new Error('MOCK refusal');
      });
      await expect(
         createSpellHandler(
            {
               name: 'x',
               itemType: 'spell',
               text: 'y',
            },
            { core: { createDocuments } },
         ),
      ).rejects.toThrow('MOCK refusal');
      expect(createDocuments).toHaveBeenCalledTimes(1);
   });

   it('registers create_spell and the spells skill through the hook when the API version is 1, and not otherwise',
      async () => {
      globalThis.Hooks = { once: vi.fn() };
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await import('../../examples/spell-text-plugin/index.js');
      // `vi.resetModules` gives each test a fresh module graph, so the handler is compared with the one `index.js` saw.
      /** @type {typeof import('../../examples/spell-text-plugin/spellTool.js')} The tool module `index.js` imported. */
      const loaded = await import('../../examples/spell-text-plugin/spellTool.js');
      /**
       * @type {typeof import('../../examples/spell-text-plugin/spellCardTool.js')} The card module `index.js` imported.
       */
      const loadedCard = await import('../../examples/spell-text-plugin/spellCardTool.js');
      expect(globalThis.Hooks.once).toHaveBeenCalledTimes(1);
      expect(globalThis.Hooks.once.mock.calls[0][0]).toBe('wiretap.registerTools');
      /** @type {Function} The registered hook callback. */
      const callback = globalThis.Hooks.once.mock.calls[0][1];
      /** @type {import('vitest').Mock} The registration call of a version 1 API. */
      const registerTool = vi.fn(() => ({
         ok: true,
         name: 'wiretap-example-spells__create_spell',
      }));
      /** @type {import('vitest').Mock} The skill registration call of a version 1 API. */
      const registerSkill = vi.fn(async () => ({
         ok: true,
         name: 'wiretap-example-spells__spells',
      }));
      await callback({
         apiVersion: 1,
         registerTool,
         registerSkill,
      });
      expect(registerTool).toHaveBeenCalledTimes(3);
      expect(registerSkill).toHaveBeenCalledTimes(1);
      expect(registerSkill.mock.calls[0][0]).toEqual({
         moduleId: 'wiretap-example-spells',
         name: 'spells',
         files: ['skills/wiretap-example-spells/SKILL.md'],
      });
      expect(registerTool.mock.calls[0][0]).toMatchObject({
         moduleId: 'wiretap-example-spells',
         name: 'create_spell',
         handler: loaded.createSpellHandler,
      });
      expect(registerTool.mock.calls[1][0]).toMatchObject({
         moduleId: 'wiretap-example-spells',
         name: 'spell_card',
         requires: 'dom',
         handler: loadedCard.spellCardHandler,
      });
      /** @type {import('vitest').Mock} The registration call of an unknown API version. */
      const laterRegisterTool = vi.fn(() => ({ ok: true }));
      /** @type {import('vitest').Mock} The skill registration call of an unknown API version. */
      const laterRegisterSkill = vi.fn(async () => ({ ok: true }));
      await callback({
         apiVersion: 2,
         registerTool: laterRegisterTool,
         registerSkill: laterRegisterSkill,
      });
      expect(laterRegisterTool).not.toHaveBeenCalled();
      expect(laterRegisterSkill).not.toHaveBeenCalled();
      expect(console.warn).toHaveBeenCalledTimes(1);
   });

   it('reports a refused registration with its reason', async () => {
      globalThis.Hooks = { once: vi.fn() };
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await import('../../examples/spell-text-plugin/index.js');
      /** @type {Function} The registered hook callback. */
      const callback = globalThis.Hooks.once.mock.calls[0][1];
      await callback({
         apiVersion: 1,
         registerTool: () => ({
            ok: false,
            reason: 'MOCK reason',
         }),
         registerSkill: async () => ({
            ok: true,
            name: 'wiretap-example-spells__spells',
         }),
      });
      // The refusing stub refuses all three tools, one warning each.
      expect(console.warn).toHaveBeenCalledTimes(3);
      /** @type {string[]} The warning lines. */
      const lines = console.warn.mock.calls.map((call) => call[0]);
      expect(lines.some((line) => line.includes('create_spell: MOCK reason'))).toBe(true);
      expect(lines.some((line) => line.includes('spell_card: MOCK reason'))).toBe(true);
      expect(lines.some((line) => line.includes('spell_area: MOCK reason'))).toBe(true);
   });

   it('warns when Wiretap refuses the skill', async () => {
      globalThis.Hooks = { once: vi.fn() };
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await import('../../examples/spell-text-plugin/index.js');
      /** @type {Function} The registered hook callback. */
      const callback = globalThis.Hooks.once.mock.calls[0][1];
      callback({
         apiVersion: 1,
         registerTool: () => ({
            ok: true,
            name: 'wiretap-example-spells__create_spell',
         }),
         registerSkill: async () => ({
            ok: false,
            reason: 'MOCK reason',
         }),
      });
      await vi.waitFor(() => {
         expect(console.warn).toHaveBeenCalledWith(
            'wiretap-example-spells | Wiretap refused the spells skill: MOCK reason',
         );
      });
      expect(console.warn).toHaveBeenCalledTimes(1);
   });

   it('registers a spell card tool that returns one PNG image beside its text', async () => {
      /** @type {{ ok: boolean }} The spell card definition as the plugin route validates it. */
      const validated = validateScriptDefinition(
         {
            ...spellCardTool,
            name: 'wiretap-example-spells__spell_card',
            moduleId: 'wiretap-example-spells',
            result: { budgetBytes: 2000 },
         },
         'plugin',
      );
      expect(validated.ok).toBe(true);
      expect(validated.warnings).toEqual([]);
      /** @type {ReturnType<typeof compileSchema>} The compile outcome of the card's schema. */
      const compiled = compileSchema(spellCardTool.inputSchema, { source: 'plugin' });
      expect(compiled.warnings).toEqual([]);
      expect(
         definitionBytes('wiretap-example-spells__spell_card', spellCardTool.description, compiled.listed),
      ).toBeLessThanOrEqual(800);
      expect(spellCardTool.description.length).toBeLessThanOrEqual(160);
      expect(spellCardTool.requires).toBe('dom');
      expect(spellCardTool.mutates).toBe(false);
      /** @type {import('vitest').Mock} The canvas context stub that records its calls. */
      const pen = { fillRect: vi.fn(), fillText: vi.fn() };
      /** @type {Record<string, unknown>} The canvas stub. */
      const canvas = {
         getContext: vi.fn(() => pen),
         toDataURL: vi.fn(() => 'data:image/png;base64,iVBORw0KGgoAAAA'),
      };
      /** @type {import('vitest').Mock} The document stub that makes the canvas. */
      const createElement = vi.fn(() => canvas);
      globalThis.fromUuid = vi.fn(async () => ({
         name: 'MOCK Spark',
         system: { description: { value: '<p>MOCK text.</p>' } },
      }));
      /** @type {unknown} The handler's answer. */
      const answer = await spellCardHandler(
         { uuid: 'Item.MOCKITEM00000001' },
         {
            shape,
            dom: { document: { createElement } },
         },
      );
      expect(createElement).toHaveBeenCalledWith('canvas');
      expect(canvas.width).toBe(512);
      expect(canvas.height).toBe(256);
      expect(canvas.toDataURL).toHaveBeenCalledWith('image/png');
      expect(pen.fillText).toHaveBeenCalledWith('MOCK Spark', 16, 40);
      expect(pen.fillText).toHaveBeenCalledWith('MOCK text.', 16, 80);
      expect(answer).toBeInstanceOf(ImageResult);
      expect(answer.result).toEqual({
         uuid: 'Item.MOCKITEM00000001',
         name: 'MOCK Spark',
      });
      expect(answer.images).toEqual([
         {
            data: 'iVBORw0KGgoAAAA',
            mimeType: 'image/png',
         },
      ]);
   });

   it('registers spell_area, which draws through ctx.core.viewScene and returns its result', async () => {
      globalThis.Hooks = { once: vi.fn() };
      await import('../../examples/spell-text-plugin/index.js');
      // The area module is loaded inside the test, so the other tests of this file run while it does not exist yet.
      /** @type {typeof import('../../examples/spell-text-plugin/areaTool.js')} The area module `index.js` imported. */
      const { spellAreaTool } = await import('../../examples/spell-text-plugin/areaTool.js');
      /** @type {Function} The registered hook callback. */
      const callback = globalThis.Hooks.once.mock.calls[0][1];
      /** @type {import('vitest').Mock} The registration call of a version 1 API. */
      const registerTool = vi.fn((input) => ({
         ok: true,
         name: `wiretap-example-spells__${input.name}`,
      }));
      await callback({
         apiVersion: 1,
         registerTool,
         registerSkill: async () => ({
            ok: true,
            name: 'wiretap-example-spells__spells',
         }),
      });
      /** @type {Record<string, unknown> | undefined} The spell_area registration. */
      const registered = registerTool.mock.calls.map((call) => call[0]).find((input) => input.name === 'spell_area');
      expect(registered).toMatchObject({
         moduleId: 'wiretap-example-spells',
         name: 'spell_area',
         requires: 'dom',
         mutates: false,
         handler: spellAreaTool.handler,
      });
      /** @type {{ ok: boolean }} The definition as the plugin route validates it. */
      const validated = validateScriptDefinition(
         {
            ...spellAreaTool.definition,
            name: 'wiretap-example-spells__spell_area',
            moduleId: 'wiretap-example-spells',
            result: { budgetBytes: 2000 },
         },
         'plugin',
      );
      expect(validated.ok).toBe(true);

      /** @type {ImageResult} The value the core view resolves. */
      const view = new ImageResult({ scene: 'MOCKSCENE0000001' }, []);
      /** @type {import('vitest').Mock} The core view. */
      const viewScene = vi.fn(async () => view);
      /** @type {unknown} The saved `game` global, put back after the handler runs. */
      const savedGame = globalThis.game;
      /** @type {object} The scene the handler may read the grid size from. */
      const scene = {
         id: 'MOCKSCENE0000001',
         dimensions: {
            size: 100,
            distance: 5,
         },
         grid: {
            size: 100,
            distance: 5,
         },
      };
      globalThis.game = {
         ...savedGame,
         scenes: {
            viewed: scene,
            get: (id) => (id === scene.id ? scene : undefined),
         },
      };
      /** @type {unknown} The handler's answer. */
      let answer;
      try {
         answer = await spellAreaTool.handler(
            {
               scene: 'MOCKSCENE0000001',
               x: 500,
               y: 500,
               radius: 2,
            },
            {
               shape,
               core: { viewScene },
            },
         );
      } finally {
         globalThis.game = savedGame;
      }
      expect(answer).toBe(view);
      expect(viewScene).toHaveBeenCalledTimes(1);
      /** @type {[{ scene: string, region: number[] }, { draw: Function }]} The view call's arguments. */
      const [viewArgs, options] = viewScene.mock.calls[0];
      expect(viewArgs.scene).toBe('MOCKSCENE0000001');
      expect(viewArgs.region).toHaveLength(4);
      expect(typeof options.draw).toBe('function');
      /** @type {{ arc: import('vitest').Mock }} A context stub that records the circle. */
      const pen = new Proxy({ arc: vi.fn() }, {
         get: (target, name) => target[name] ?? (typeof name === 'string' ? () => {} : undefined),
         set: () => true,
      });
      await options.draw(pen, {
         toImage: (x, y) => [
            x,
            y,
         ],
         scale: 1,
         region: viewArgs.region,
      });
      expect(pen.arc).toHaveBeenCalled();
   });

   it('refuses a spell card for a UUID no document has', async () => {
      globalThis.fromUuid = vi.fn(async () => null);
      await expect(
         spellCardHandler({ uuid: 'Item.MISSING' }, { shape, dom: { document: {} } }),
      ).rejects.toThrow('No document has the UUID');
   });

   it('ships a skill Wiretap accepts', () => {
      /** @type {{ path: string, text: string }[]} The skill's files as Wiretap reads them. */
      const files = [
         {
            path: 'SKILL.md',
            text: readFileSync(
               new URL('../../examples/spell-text-plugin/skills/wiretap-example-spells/SKILL.md', import.meta.url),
               'utf8',
            ),
         },
      ];
      /** @type {ReturnType<typeof validateSkillEntry>} The validator outcome. */
      const validated = validateSkillEntry({
         moduleId: 'wiretap-example-spells',
         name: 'wiretap-example-spells__spells',
         files,
      });
      expect(validated.ok).toBe(true);
      // A plain skill has no powers, so no GM review holds it.
      expect(inspectSkill(files).powers).toEqual([]);
   });

   it('the guide skill names its tool', () => {
      /** @type {string} The guide skill text. */
      const text = readFileSync(
         new URL('../../examples/spell-text-plugin/skills/wiretap-example-spells/SKILL.md', import.meta.url),
         'utf8',
      );
      expect(text).toMatch(/^---\r?\nname: wiretap-example-spells\r?\ndescription: .+\r?\n---\r?\n/);
      expect(text).toContain('mcp__wiretap__wiretap-example-spells__create_spell');
      expect(text.split('\n').length).toBeLessThan(40);
   });
});
