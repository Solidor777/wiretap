import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { INSPECT_PROPERTIES } from '../../src/bridge/inspect/cascade.js';
import { takePicture } from '../../src/bridge/inspect/picture.js';
import { SCRIPT_TIMEOUT_MS } from '../../src/bridge/scripts/callTool.js';
import { ImageResult } from '../../src/bridge/scripts/imageResult.js';
import { inspectElementDefinition } from '../../src/bridge/scripts/inspectDefinitions.js';
import { inspectElementHandler } from '../../src/bridge/scripts/inspectElement.js';
import { compileSchema } from '../../shared/schemaValidate.js';
import { definitionBytes, validateScriptDefinition } from '../../shared/scripts.js';

vi.mock('~/bridge/inspect/picture.js', () => ({ takePicture: vi.fn() }));

vi.mock('~/bridge/inspect/elements.js', async (importOriginal) => {
   /** @type {object} The real module. */
   const actual = await importOriginal();
   return {
      ...actual,
      browserView: () => ({
         getComputedStyle: () => ({
            getPropertyValue: (property) => (property === 'display' ? 'block' : ''),
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            overflowX: 'visible',
            overflowY: 'visible',
            position: 'static',
            fontSize: '16px',
            fontFamily: 'Signika, sans-serif',
            color: 'rgb(0, 0, 0)',
            backgroundColor: 'rgba(0, 0, 0, 0)',
         }),
         rectOf: () => ({
            x: 10,
            y: 20,
            width: 100,
            height: 30,
         }),
         viewport: () => ({
            width: 1000,
            height: 800,
            scrollX: 0,
            scrollY: 0,
         }),
         elementFromPoint: () => null,
      }),
   };
});

/** @type {{ dom: { document: Document }, signal: AbortSignal, log: () => void }} The call context. */
let ctx;

/** @type {string} The endpoint kind the game setting reports. */
let endpointKind;

beforeEach(() => {
   endpointKind = 'human';
   document.body.innerHTML = '';
   vi.stubGlobal('game', { settings: { get: () => endpointKind } });
   vi.stubGlobal('matchMedia', () => ({ matches: true }));
   vi.stubGlobal('CSS', { supports: () => true });
   vi.mocked(takePicture).mockReset();
   ctx = {
      dom: { document },
      signal: new AbortController().signal,
      log: () => {},
   };
});

afterEach(() => {
   vi.unstubAllGlobals();
});

describe('inspect_element definition', () => {
   it('keeps the definition valid, small and routed to the DOM', () => {
      expect(validateScriptDefinition(inspectElementDefinition, 'shipped').ok).toBe(true);
      expect(inspectElementDefinition).toMatchObject({
         requires: 'dom',
         mutates: false,
         result: { budgetBytes: 4000 },
      });
      expect(inspectElementDefinition.description.length).toBeLessThanOrEqual(160);
      expect(
         definitionBytes(
            'inspect_element',
            inspectElementDefinition.description,
            compileSchema(inspectElementDefinition.inputSchema).listed,
         ),
      ).toBeLessThanOrEqual(800);
   });

   it('refuses an empty selector and an empty window title', () => {
      /** @type {{ validate: (args: object) => { ok: boolean } }} The compiled schema. */
      const compiled = compileSchema(inspectElementDefinition.inputSchema);
      expect(compiled.validate({ selector: '' }).ok).toBe(false);
      expect(compiled.validate({ window: '' }).ok).toBe(false);
      expect(compiled.validate({ selector: 'div' }).ok).toBe(true);
   });
});

describe('inspectElementHandler', () => {
   it('refuses method without picture', async () => {
      await expect(inspectElementHandler({
         selector: 'div',
         method: 'exact',
      }, ctx)).rejects.toMatchObject({
         code: 'ARGS_INVALID',
         message: 'method needs picture: true.',
      });
   });

   it('returns the match list and takes no picture', async () => {
      document.body.innerHTML = '<ul><li>a</li><li>b</li><li>c</li></ul>';
      const result = await inspectElementHandler({
         selector: 'li',
         picture: true,
      }, ctx);
      expect(result).toEqual({
         matches: 3,
         list: expect.any(Array),
      });
      expect(result.list).toHaveLength(3);
      for (const row of result.list) {
         expect(Object.keys(row)).toEqual([
            'match',
            'tag',
            'path',
            'label',
            'box',
         ]);
      }
      expect(takePicture).not.toHaveBeenCalled();
   });

   it('returns the element row with its path and ten rules, and depth-1 children by default', async () => {
      document.body.innerHTML = '<div id="target"><p><span>x</span></p><p>y</p></div>';
      const result = await inspectElementHandler({ selector: '#target' }, ctx);
      expect(Object.keys(result.element.rules)).toEqual(INSPECT_PROPERTIES);
      expect(result.element.path).toBe('html > body > div#target');
      expect(result.children).toHaveLength(2);
      expect(result.children.every((row) => row.depth === 1)).toBe(true);
      expect(result.picture).toBeUndefined();
   });

   it('names the human endpoint in the element report', async () => {
      document.body.innerHTML = '<div id="target"></div>';
      const result = await inspectElementHandler({ selector: '#target' }, ctx);
      expect(result.endpoint).toBe('human');
   });

   it('names the agent endpoint in the element report', async () => {
      endpointKind = 'agent';
      document.body.innerHTML = '<div id="target"></div>';
      const result = await inspectElementHandler({ selector: '#target' }, ctx);
      expect(result.endpoint).toBe('agent');
   });

   it('refuses a picture of the board with CAPTURE_USE_VIEW_SCENE', async () => {
      document.body.innerHTML = '<div id="board"></div>';
      await expect(inspectElementHandler({
         selector: '#board',
         picture: true,
      }, ctx)).rejects.toMatchObject({
         code: 'CAPTURE_USE_VIEW_SCENE',
         message: 'The game board is not captured here; use view_scene.',
      });
      expect(takePicture).not.toHaveBeenCalled();
   });

   it('pairs one PNG and the picture label with the text', async () => {
      document.body.innerHTML = '<div id="target"></div>';
      vi.mocked(takePicture).mockResolvedValue({
         method: 'redrawn',
         scale: 1,
         data: 'iVBORw0KGgoAAAA',
      });
      const result = await inspectElementHandler({
         selector: '#target',
         picture: true,
      }, ctx);
      expect(result).toBeInstanceOf(ImageResult);
      expect(result.result.picture).toEqual({
         method: 'redrawn',
         scale: 1,
      });
      expect(result.images).toEqual([
         {
            data: 'iVBORw0KGgoAAAA',
            mimeType: 'image/png',
         },
      ]);
   });

   it('returns the numbers with a failed note when the picture fails', async () => {
      document.body.innerHTML = '<div id="target"></div>';
      vi.mocked(takePicture).mockResolvedValue({ failed: 'CAPTURE_FAILED' });
      const result = await inspectElementHandler({
         selector: '#target',
         picture: true,
      }, ctx);
      expect(result).not.toBeInstanceOf(ImageResult);
      expect(result.picture).toEqual({ failed: 'CAPTURE_FAILED' });
      expect(result.element.rules).toBeDefined();
   });

   it('hands the call\'s abort signal and the end of the script limit to the picture', async () => {
      document.body.innerHTML = '<div id="target"></div>';
      vi.mocked(takePicture).mockResolvedValue({ failed: 'CAPTURE_FAILED' });
      vi.spyOn(performance, 'now').mockReturnValue(500);
      await inspectElementHandler({
         selector: '#target',
         picture: true,
      }, ctx);
      vi.mocked(performance.now).mockRestore();
      expect(vi.mocked(takePicture).mock.calls[0][2]).toMatchObject({
         signal: ctx.signal,
         endsAt: 500 + SCRIPT_TIMEOUT_MS,
      });
   });

   it('passes the method and agent: false for a human endpoint', async () => {
      document.body.innerHTML = '<div id="target"></div>';
      vi.mocked(takePicture).mockResolvedValue({ failed: 'CAPTURE_FAILED' });
      await inspectElementHandler({
         selector: '#target',
         picture: true,
         method: 'exact',
      }, ctx);
      expect(takePicture).toHaveBeenCalledWith(
         document.querySelector('#target'),
         'exact',
         expect.objectContaining({ agent: false }),
      );
   });

   it('passes agent: true when the endpointKind setting is agent', async () => {
      endpointKind = 'agent';
      document.body.innerHTML = '<div id="target"></div>';
      vi.mocked(takePicture).mockResolvedValue({ failed: 'CAPTURE_FAILED' });
      await inspectElementHandler({
         selector: '#target',
         picture: true,
      }, ctx);
      expect(takePicture).toHaveBeenCalledWith(
         document.querySelector('#target'),
         'auto',
         expect.objectContaining({ agent: true }),
      );
   });

   it('keeps the serialized text within 4,000 bytes and reports the rows cut', async () => {
      document.body.innerHTML = '<div id="target">' +
         Array.from({ length: 60 }, (_, index) => '<p class="row-' + index + ' a b c">t</p>').join('') +
         '</div>';
      const result = await inspectElementHandler({ selector: '#target' }, ctx);
      expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(4000);
      expect(result.rowsCut).toBeGreaterThan(0);
      expect(result.children.length + result.rowsCut).toBe(60);
   });
});
