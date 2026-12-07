import { describe, it, expect, vi, afterEach } from 'vitest';
import { MARGIN_LEFT, MARGIN_TOP } from '../../src/bridge/view/plan.js';
import { DEFAULT_PHASES, renderView, transformOf } from '../../src/bridge/view/render.js';
import { drawLights, drawTokens } from '../../src/bridge/view/overlays.js';

/**
 * @typedef {object} RecordedCall
 * @property {string} name - The context method called.
 * @property {unknown[]} args - Its arguments.
 * @property {{ globalAlpha: number, strokeStyle: string, lineDash: number[] }} state - The drawing state at the call.
 */

/**
 * Build a fake 2D context that records every method call with the drawing state at that moment. `save` and
 * `restore` keep a stack of the state, as a real context does.
 * @returns {{ context: object, calls: RecordedCall[] }} The context and its call record.
 */
function fakeContext() {
   /** @type {RecordedCall[]} Every call, in order. */
   const calls = [];
   /** @type {Record<string, unknown>} The settable drawing state. */
   let state = {
      globalAlpha: 1,
      strokeStyle: '#000000',
      fillStyle: '#000000',
      lineWidth: 1,
      lineDash: [],
      font: '10px sans-serif',
      textAlign: 'start',
      textBaseline: 'alphabetic',
   };
   /** @type {Record<string, unknown>[]} The states `save` pushed. */
   const stack = [];
   /** @type {Record<string, Function>} Methods with behaviour beyond recording. */
   const special = {
      save: () => stack.push({ ...state }),
      restore: () => {
         state = stack.pop() ?? state;
      },
      setLineDash: (dash) => {
         state.lineDash = [...dash];
      },
      getLineDash: () => [...state.lineDash],
      measureText: (text) => ({ width: String(text).length * 6 }),
   };
   /** @type {object} The context proxy. */
   const context = new Proxy({}, {
      get(target, name) {
         if (name === 'then' || typeof name === 'symbol') {
            return undefined;
         }
         if (name in state) {
            return state[name];
         }
         return (...args) => {
            calls.push({
               name,
               args,
               state: {
                  globalAlpha: state.globalAlpha,
                  strokeStyle: state.strokeStyle,
                  lineDash: [...state.lineDash],
               },
            });
            return special[name]?.(...args);
         };
      },
      set(target, name, value) {
         state[name] = value;
         return true;
      },
   });
   return {
      context,
      calls,
   };
}

/**
 * Make `document.createElement('canvas')` return a fake canvas around a fake context; other tags are made as usual.
 * @returns {{ canvas: object, calls: RecordedCall[] }} The fake canvas and its context's call record.
 */
function fakeCanvas() {
   /** @type {{ context: object, calls: RecordedCall[] }} The fake context. */
   const { context, calls } = fakeContext();
   /** @type {object} The fake canvas. */
   const canvas = {
      width: 0,
      height: 0,
      getContext: () => context,
      toDataURL: () => 'data:image/png;base64,iVBORw0KGgo',
   };
   /** @type {Function} The real element factory. */
   const real = document.createElement.bind(document);
   vi.spyOn(document, 'createElement').mockImplementation(
      (tag, options) => (tag === 'canvas' ? canvas : real(tag, options)),
   );
   return {
      canvas,
      calls,
   };
}

/** @type {{ x: number, y: number, w: number, h: number }} The region every render shows. */
const region = {
   x: 100,
   y: 100,
   w: 1280,
   h: 640,
};

/**
 * @type {{ scale: number, width: number, height: number, imageWidth: number, imageHeight: number }} A plan at scale 1.
 */
const plan = {
   scale: 1,
   width: 1280,
   height: 640,
   imageWidth: 1280 + MARGIN_LEFT,
   imageHeight: 640 + MARGIN_TOP,
};

/** @type {{ dimensions: { size: number, distance: number } }} The scene the overlays read the grid from. */
const scene = {
   dimensions: {
      size: 100,
      distance: 5,
   },
};

/**
 * Build a render input with no tiles, overlays or numbers.
 * @returns {object} The input of `renderView`.
 */
function baseInput() {
   return {
      document,
      target: {
         scene,
         level: {
            id: 'LEVEL00000000001',
            elevation: {
               bottom: 0,
               top: 20,
            },
         },
      },
      region,
      plan,
      background: {
         naturalWidth: 1280,
         naturalHeight: 640,
      },
      tiles: [],
      overlays: [],
      numbers: {},
   };
}

/**
 * Build render phases that each push their name, in place of the default phases.
 * @param {string[]} order - The list each phase pushes to.
 * @returns {{ drawBackground: Function, drawTiles: Function, drawOverlays: Function, drawLattice: Function }} Four
 * recording stand-ins for the default render phases.
 */
function phasesPushing(order) {
   return {
      drawBackground: () => order.push('background'),
      drawTiles: () => order.push('tiles'),
      drawOverlays: () => order.push('overlays'),
      drawLattice: () => order.push('lattice'),
   };
}

afterEach(() => {
   vi.restoreAllMocks();
});

describe('renderView', () => {
   it('draws background, tiles, overlays, the draw hook, then the lattice', async () => {
      /** @type {{ canvas: object }} The fake canvas the render draws on. */
      const { canvas } = fakeCanvas();
      /** @type {string[]} The phase names in call order. */
      const order = [];
      /** @type {unknown} The rendered canvas. */
      const rendered = await renderView({
         ...baseInput(),
         draw: () => order.push('hook'),
      }, phasesPushing(order));
      expect(order).toEqual([
         'background',
         'tiles',
         'overlays',
         'hook',
         'lattice',
      ]);
      expect(rendered).toBe(canvas);
      expect(canvas.width).toBe(plan.imageWidth);
      expect(canvas.height).toBe(plan.imageHeight);
   });

   it('passes the hook a transform from scene coordinates to image pixels', async () => {
      fakeCanvas();
      /** @type {import('vitest').Mock} The draw hook. */
      const draw = vi.fn();
      await renderView({
         ...baseInput(),
         draw,
      }, phasesPushing([]));
      expect(draw).toHaveBeenCalledTimes(1);
      /** @type {[object, { toImage: Function, region: number[] }]} The hook's arguments. */
      const [context, transform] = draw.mock.calls[0];
      expect(typeof context.fillRect).toBe('function');
      expect(transform.toImage(100, 100)).toEqual([
         MARGIN_LEFT,
         MARGIN_TOP,
      ]);
      expect(transform.toImage(200, 150)).toEqual([
         MARGIN_LEFT + 100,
         MARGIN_TOP + 50,
      ]);
      expect(transform.region).toEqual([
         100,
         100,
         1280,
         640,
      ]);
      expect(transformOf(region, plan).toImage(1380, 740)).toEqual([
         MARGIN_LEFT + 1280,
         MARGIN_TOP + 640,
      ]);
   });

   it('draws overhead tiles see-through with a dashed outline', async () => {
      /**
       * Render one tile with only the default tile phase and return what the context recorded.
       * @param {number} elevation - The tile elevation; the level's top is 20.
       * @returns {Promise<RecordedCall[]>} The recorded calls.
       */
      async function renderTile(elevation) {
         /** @type {{ calls: RecordedCall[] }} The fake canvas's call record. */
         const { calls } = fakeCanvas();
         /** @type {object} The tile's loaded image. */
         const image = {
            naturalWidth: 200,
            naturalHeight: 200,
         };
         await renderView({
            ...baseInput(),
            tiles: [
               {
                  document: {
                     id: 'TILE000000000001',
                     x: 300,
                     y: 300,
                     width: 200,
                     height: 200,
                     elevation,
                     sort: 0,
                     levels: new Set(),
                     texture: { src: 'tiles/mock.png' },
                  },
                  image,
               },
            ],
         }, {
            ...DEFAULT_PHASES,
            drawBackground: () => {},
            drawOverlays: () => {},
            drawLattice: () => {},
         });
         vi.restoreAllMocks();
         /** @type {RecordedCall[]} The calls that drew the tile's image. */
         const drawn = calls.filter((call) => call.name === 'drawImage' && call.args[0] === image);
         expect(drawn.length, `tile at elevation ${elevation} is drawn`).toBeGreaterThan(0);
         return calls;
      }
      /** @type {RecordedCall[]} The calls of a ground tile. */
      const ground = await renderTile(0);
      /** @type {RecordedCall[]} The calls of an overhead tile. */
      const overhead = await renderTile(20);
      /**
       * Test whether a call drew an image see-through.
       * @param {RecordedCall} call - A recorded call.
       * @returns {boolean} True for a `drawImage` at half opacity.
       */
      const seeThrough = (call) => call.name === 'drawImage' && call.state.globalAlpha === 0.5;
      /**
       * Test whether a call set a dash pattern.
       * @param {RecordedCall} call - A recorded call.
       * @returns {boolean} True for a `setLineDash` with a non-empty pattern.
       */
      const dashed = (call) => call.name === 'setLineDash' && call.args[0].length > 0;
      expect(ground.some(seeThrough)).toBe(false);
      expect(ground.some(dashed)).toBe(false);
      expect(overhead.some(seeThrough)).toBe(true);
      expect(overhead.some(dashed)).toBe(true);
   });

   it('marks a hidden token in its label and greys an off light', () => {
      /** @type {ReturnType<typeof transformOf>} The scene-to-image transform. */
      const transform = transformOf(region, plan);
      /** @type {{ context: object, calls: RecordedCall[] }} The context the tokens are drawn on. */
      const tokens = fakeContext();
      drawTokens(tokens.context, [
         {
            label: 't1',
            document: {
               id: 'TOKEN00000000001',
               name: 'MOCK Guard',
               x: 400,
               y: 400,
               width: 1,
               height: 1,
               hidden: true,
            },
         },
         {
            label: 't2',
            document: {
               id: 'TOKEN00000000002',
               name: 'MOCK Scout',
               x: 600,
               y: 400,
               width: 1,
               height: 1,
               hidden: false,
            },
         },
      ], transform, scene);
      /** @type {string[]} Every text drawn for the tokens. */
      const texts = tokens.calls.filter((call) => call.name === 'fillText').map((call) => String(call.args[0]));
      // The marker number and the name may be one text or two; the hidden mark goes with the hidden token's name.
      expect(texts.some((text) => text.includes('t1'))).toBe(true);
      expect(texts.some((text) => text.includes('t2'))).toBe(true);
      expect(texts.some((text) => text.includes('MOCK Guard') && text.includes('(hidden)'))).toBe(true);
      expect(texts.some((text) => text.includes('MOCK Scout'))).toBe(true);
      expect(texts.some((text) => text.includes('(hidden)') && (text.includes('t2') || text.includes('MOCK Scout'))))
         .toBe(false);

      /**
       * Draw one light and return the stroke colours used.
       * @param {boolean} hidden - Whether the light is off.
       * @returns {string[]} The `strokeStyle` of every stroke.
       */
      function lightStrokes(hidden) {
         /** @type {{ context: object, calls: RecordedCall[] }} The context the light is drawn on. */
         const lights = fakeContext();
         drawLights(lights.context, [
            {
               label: 'l1',
               document: {
                  id: 'LIGHT00000000001',
                  x: 500,
                  y: 500,
                  hidden,
                  config: {
                     bright: 2,
                     dim: 4,
                  },
               },
            },
         ], transform, scene);
         return lights.calls.filter((call) => call.name === 'stroke').map((call) => call.state.strokeStyle);
      }
      expect(lightStrokes(true)).toContain('#808080');
      expect(lightStrokes(false)).not.toContain('#808080');
      expect(lightStrokes(false).length).toBeGreaterThan(0);
   });

   it('appends nothing to the document', async () => {
      fakeCanvas();
      /** @type {number} The body's child count before the render. */
      const before = document.body.children.length;
      await renderView({
         ...baseInput(),
         draw: () => {},
      }, phasesPushing([]));
      expect(document.body.children.length).toBe(before);
   });
});
