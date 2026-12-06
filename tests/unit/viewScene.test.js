import { describe, it, expect, vi } from 'vitest';
import { VIEW_TEXT_MAX_BYTES, viewScene } from '../../src/bridge/view/viewCore.js';
import { viewSceneDefinition } from '../../src/bridge/scripts/viewDefinitions.js';
import { viewSceneHandler } from '../../src/bridge/scripts/viewScene.js';
import { ImageResult } from '../../src/bridge/scripts/imageResult.js';
import { validateScriptDefinition } from '../../shared/scripts.js';

/** @type {string} The prefix of a PNG data URL; the image data is the base64 text after it. */
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

/** @type {string} The start of every PNG file in plain base64. */
const PNG_BASE64_START = 'iVBORw0KGgo';

/**
 * @typedef {object} RecordedCall
 * @property {string} name - The context method called, or `hook` for the draw hook.
 * @property {unknown[]} args - Its arguments.
 */

/**
 * Build a fake 2D context that records every method call into a shared list.
 * @param {RecordedCall[]} calls - The list every call is pushed to.
 * @returns {object} A proxy that records method calls and keeps the drawing state.
 */
function fakeContext(calls) {
   /** @type {Record<string, unknown>} The settable drawing state. */
   const state = {
      globalAlpha: 1,
      strokeStyle: '#000000',
      fillStyle: '#000000',
      lineWidth: 1,
      font: '10px sans-serif',
      textAlign: 'start',
      textBaseline: 'alphabetic',
   };
   return new Proxy({}, {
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
            });
            if (name === 'measureText') {
               return { width: String(args[0]).length * 6 };
            }
            if (name === 'getLineDash') {
               return [];
            }
            return undefined;
         };
      },
      set(target, name, value) {
         state[name] = value;
         return true;
      },
   });
}

/**
 * @typedef {object} FakeEnv
 * @property {{ game: object, document: object }} deps - The `viewScene` deps: the game and the DOM document.
 * @property {RecordedCall[]} calls - Every call made on every canvas context.
 * @property {object[]} canvases - Every canvas the render made.
 * @property {{ count: number }} encodes - How many times a canvas was encoded.
 * @property {object} scene - The Scene stub the game resolves.
 * @property {object} level - The scene's only level.
 */

/**
 * Build a stand-in for a Foundry collection: iterable over its documents, with `get`, `contents` and `size`.
 * @param {object[]} documents - The stubs the collection holds, in creation order.
 * @returns {object} The collection stand-in.
 */
function collection(documents) {
   return {
      get: (id) => documents.find((entry) => entry.id === id),
      contents: [...documents],
      size: documents.length,
      filter: (test) => documents.filter(test),
      map: (change) => documents.map(change),
      [Symbol.iterator]: () => documents[Symbol.iterator](),
   };
}

/**
 * Build a scene, its documents, a fake DOM document and the deps `viewScene` takes.
 * @param {object} [options] - The scene to build.
 * @param {number} [options.walls] - How many walls, each on every level.
 * @param {number} [options.tokens] - How many tokens, each on the level.
 * @param {number} [options.width] - The scene rectangle width.
 * @param {number} [options.height] - The scene rectangle height.
 * @param {string | null} [options.background] - The level background path; null for none.
 * @param {object} [options.textures] - Placement fields that replace the defaults.
 * @param {(canvas: object) => string} [options.encode] - The base64 text after the PNG prefix for a canvas.
 * @param {(src: string) => boolean} [options.loads] - Whether an image path decodes.
 * @param {{ elevation: number, src: string }[]} [options.tiles] - The tiles, each with its elevation and image path.
 * @param {(src: string) => boolean} [options.foreign] - Whether an image path is served from another origin that
 * sends no CORS headers.
 * @returns {FakeEnv} The environment.
 */
function makeEnv({
   walls = 1,
   tokens = 1,
   width = 1000,
   height = 800,
   background = 'maps/mock.png',
   textures = {},
   encode = () => `${PNG_BASE64_START}AAAA`,
   loads = () => true,
   foreign = () => false,
   tiles = [
      {
         elevation: 0,
         src: 'tiles/mock.png',
      },
   ],
} = {}) {
   /** @type {RecordedCall[]} Every context call. */
   const calls = [];
   /** @type {object[]} Every canvas made. */
   const canvases = [];
   /** @type {{ count: number }} The encode count. */
   const encodes = { count: 0 };
   /** @type {object} The scene's only level. */
   const level = {
      id: 'LEVEL00000000001',
      elevation: {
         bottom: 0,
         top: 20,
      },
      background: { src: background },
      textures: {
         anchorX: 0.5,
         anchorY: 0.5,
         offsetX: 0,
         offsetY: 0,
         fit: 'fill',
         scaleX: 1,
         scaleY: 1,
         rotation: 0,
         ...textures,
      },
   };
   /**
    * Build a 16-character document id from a prefix and a row number.
    * @param {string} prefix - The id start.
    * @param {number} row - The row number.
    * @returns {string} The prefix followed by the zero-padded row number.
    */
   const idOf = (prefix, row) => `${prefix}${String(row + 1).padStart(16 - prefix.length, '0')}`;
   /** @type {object} The Scene stub with its placeables and dimensions. */
   const scene = {
      id: 'SCENE00000000001',
      initialLevel: level,
      levels: collection([level]),
      walls: collection(Array.from({ length: walls }, (unused, row) => ({
         id: row === 0 ? 'WALL0000000000A1' : idOf('WALL', row),
         c: [
            200,
            200 + (row % 600),
            600,
            200 + (row % 600),
         ],
         move: 20,
         sight: 20,
         light: 20,
         door: 0,
         levels: new Set(),
         _stats: { createdTime: row + 1 },
      }))),
      tokens: collection(Array.from({ length: tokens }, (unused, row) => ({
         id: row === 0 ? 'TOKEN000000000A1' : idOf('TOKEN', row),
         name: `MOCK Token ${row + 1}`,
         x: 300,
         y: 300,
         width: 1,
         height: 1,
         hidden: false,
         level: level.id,
         _stats: { createdTime: row + 1 },
      }))),
      tiles: collection(tiles.map((tile, row) => ({
         id: idOf('TILE', row),
         x: 500,
         y: 500,
         width: 200,
         height: 200,
         elevation: tile.elevation,
         sort: row,
         levels: new Set(),
         texture: { src: tile.src },
         _stats: { createdTime: row + 1 },
      }))),
      lights: collection([
         {
            id: 'LIGHT00000000001',
            x: 700,
            y: 600,
            hidden: false,
            levels: new Set(),
            config: {
               bright: 2,
               dim: 4,
            },
            _stats: { createdTime: 1 },
         },
      ]),
      dimensions: {
         sceneX: 100,
         sceneY: 100,
         sceneWidth: width,
         sceneHeight: height,
         width: width + 200,
         height: height + 200,
         size: 100,
         distance: 5,
      },
      grid: { units: 'ft' },
   };
   /**
    * A stand-in for the DOM image class: it decodes when `loads` says the path loads. A path from another origin
    * without CORS headers fails to decode when the image asks for CORS, as a browser refuses it.
    */
   class FakeImage {
      /** @type {string} The image path. */
      src = '';

      /** @type {string | null} The CORS mode the image is requested with; null for none, as in the DOM. */
      crossOrigin = null;

      /** @type {number} The decoded image width in pixels. */
      naturalWidth = width;

      /** @type {number} The decoded image height in pixels. */
      naturalHeight = height;

      /**
       * Decode the image as a browser would, failing for a path `loads` refuses.
       * @returns {Promise<void>} Resolves when the path loads, else rejects.
       */
      decode() {
         if (foreign(this.src) && this.crossOrigin !== null) {
            return Promise.reject(new Error('MOCK CORS failure'));
         }
         return loads(this.src) ? Promise.resolve() : Promise.reject(new Error('MOCK decode failure'));
      }
   }
   /** @type {object} The fake DOM document. */
   const domDocument = {
      defaultView: { Image: FakeImage },
      createElement: (tag) => {
         if (tag !== 'canvas') {
            throw new Error(`Unexpected element ${tag}`);
         }
         /** @type {object} The fake canvas. */
         const canvas = {
            width: 0,
            height: 0,
            getContext: () => fakeContext(calls),
            toDataURL: (type) => {
               encodes.count += 1;
               if (calls.some((call) => call.name === 'drawImage' && call.args[0] instanceof FakeImage
                  && foreign(call.args[0].src) && call.args[0].crossOrigin === null)) {
                  throw Object.assign(new Error('MOCK tainted canvas'), { name: 'SecurityError' });
               }
               expect(type).toBe('image/png');
               return PNG_DATA_URL_PREFIX + encode(canvas);
            },
         };
         canvases.push(canvas);
         return canvas;
      },
   };
   return {
      deps: {
         game: {
            scenes: {
               viewed: scene,
               get: (id) => (id === scene.id ? scene : undefined),
            },
         },
         document: domDocument,
      },
      calls,
      canvases,
      encodes,
      scene,
      level,
   };
}

describe('viewScene', () => {
   it('returns one PNG and { scene, level, region, scale, overlays, legend }', async () => {
      /** @type {FakeEnv} The environment. */
      const env = makeEnv();
      /** @type {ImageResult} The view. */
      const result = await viewScene({}, {}, env.deps);
      expect(result).toBeInstanceOf(ImageResult);
      expect(result.images).toHaveLength(1);
      expect(result.images[0].mimeType).toBe('image/png');
      expect(result.images[0].data.startsWith(PNG_BASE64_START)).toBe(true);
      /** @type {Record<string, unknown>} The text part. */
      const text = result.result;
      expect(Object.keys(text).sort()).toEqual([
         'legend',
         'level',
         'overlays',
         'region',
         'scale',
         'scene',
      ]);
      expect(text.scene).toBe('SCENE00000000001');
      expect(text.level).toBe('LEVEL00000000001');
      expect(text.region).toEqual([
         100,
         100,
         1000,
         800,
      ]);
      expect(typeof text.scale).toBe('number');
      expect(text.legend).toMatchObject({
         w1: 'WALL0000000000A1',
         t1: 'TOKEN000000000A1',
      });
   });

   it('draws walls and tokens when overlays is not given', async () => {
      /** @type {Record<string, unknown>} The text part. */
      const text = (await viewScene({}, {}, makeEnv().deps)).result;
      expect(text.overlays).toEqual([
         'walls',
         'tokens',
      ]);
      expect(Object.keys(text.legend).sort()).toEqual([
         't1',
         'w1',
      ]);
      /** @type {Record<string, unknown>} The text part with every overlay. */
      const every = (await viewScene({
         overlays: [
            'walls',
            'tokens',
            'tiles',
            'lights',
         ],
      }, {}, makeEnv().deps)).result;
      expect(every.legend).toEqual({
         w1: 'WALL0000000000A1',
         t1: 'TOKEN000000000A1',
         i1: 'TILE000000000001',
         l1: 'LIGHT00000000001',
      });
   });

   it('cuts the legend past 4,000 bytes and says how many were left out', async () => {
      expect(VIEW_TEXT_MAX_BYTES).toBe(4000);
      /** @type {Record<string, unknown>} The text part of a scene with 600 walls and 200 tokens. */
      const text = (await viewScene({}, {}, makeEnv({
         walls: 600,
         tokens: 200,
      }).deps)).result;
      expect(Buffer.byteLength(JSON.stringify(text))).toBeLessThanOrEqual(4000);
      expect(text.legendCut).toBeGreaterThan(0);
      expect(text.legend.w1).toBeDefined();
      expect(Object.keys(text.legend).length + text.legendCut).toBe(800);
   });

   it('calls draw(context2d, transform) once, after the overlays and before the lattice', async () => {
      /** @type {FakeEnv} The environment. */
      const env = makeEnv();
      /** @type {import('vitest').Mock} The draw hook; it marks its place in the call record. */
      const draw = vi.fn(() => {
         env.calls.push({
            name: 'hook',
            args: [],
         });
      });
      await viewScene({}, { draw }, env.deps);
      expect(draw).toHaveBeenCalledTimes(1);
      /** @type {[object, { toImage: Function }]} The hook's arguments. */
      const [context, transform] = draw.mock.calls[0];
      expect(typeof context.fillRect).toBe('function');
      expect(typeof transform.toImage).toBe('function');
      /** @type {number} Where the hook ran. */
      const hook = env.calls.findIndex((call) => call.name === 'hook');
      /** @type {number} Where the first wall label was drawn. */
      const wallLabel = env.calls.findIndex(
         (call) => call.name === 'fillText' && String(call.args[0]).startsWith('w1'),
      );
      /** @type {number} Where the last lattice coordinate label was drawn. */
      const latticeLabel = env.calls.findLastIndex((call) => call.name === 'fillText' && /^\d+$/.test(call.args[0]));
      expect(wallLabel).toBeGreaterThanOrEqual(0);
      expect(wallLabel).toBeLessThan(hook);
      expect(latticeLabel).toBeGreaterThan(hook);
      expect(env.calls.slice(0, hook).some((call) => call.name === 'fillText' && /^\d+$/.test(call.args[0])))
         .toBe(false);
   });

   it('refuses as markup does: NO_BACKGROUND, BACKGROUND_TRANSFORMED, BACKGROUND_UNREADABLE', async () => {
      await expect(viewScene({}, {}, makeEnv({ background: null }).deps)).rejects.toMatchObject({
         code: 'NO_BACKGROUND',
      });
      await expect(viewScene({}, {}, makeEnv({ textures: { scaleX: 2 } }).deps)).rejects.toMatchObject({
         code: 'BACKGROUND_TRANSFORMED',
      });
      await expect(viewScene({}, {}, makeEnv({ loads: (src) => src !== 'maps/mock.png' }).deps)).rejects
         .toMatchObject({ code: 'BACKGROUND_UNREADABLE' });
      /** @type {FakeEnv} A view whose canvas the browser refuses to read, as for a background from another origin. */
      const tainted = makeEnv({
         encode: () => {
            throw Object.assign(new Error('MOCK tainted canvas'), { name: 'SecurityError' });
         },
      });
      await expect(viewScene({}, {}, tainted.deps)).rejects.toMatchObject({ code: 'BACKGROUND_UNREADABLE' });
   });

   it('keeps the image within 1,280 px and 880,000 base64 characters, else VIEW_TOO_LARGE after 6 renders',
      async () => {
      /** @type {FakeEnv} A large scene whose encoded size follows the canvas area. */
      const large = makeEnv({
         width: 4000,
         height: 3000,
         encode: (canvas) => PNG_BASE64_START + 'A'.repeat(Math.floor(canvas.width * canvas.height * 0.9)),
      });
      /** @type {ImageResult} The view. */
      const result = await viewScene({}, {}, large.deps);
      expect(result.images[0].data.length).toBeLessThanOrEqual(880000);
      expect(large.encodes.count).toBeGreaterThan(1);
      for (const canvas of large.canvases) {
         expect(Math.max(canvas.width, canvas.height)).toBeLessThanOrEqual(1280);
      }
      /** @type {FakeEnv} A scene whose every render is too large. */
      const tooLarge = makeEnv({ encode: () => PNG_BASE64_START + 'A'.repeat(880000) });
      await expect(viewScene({}, {}, tooLarge.deps)).rejects.toMatchObject({ code: 'VIEW_TOO_LARGE' });
      expect(tooLarge.encodes.count).toBe(6);
   });

   it('draws every tile image by default, only those below the level top for ground, none for none', async () => {
      /**
       * Render a scene with one ground tile and one overhead tile and list the tile images drawn.
       * @param {object} args - The view_scene arguments.
       * @returns {Promise<string[]>} The image path of every tile `drawImage` call, sorted.
       */
      async function tileImagesDrawn(args) {
         /** @type {FakeEnv} A scene whose level top is 20, with a tile at 0 and a tile at 20. */
         const env = makeEnv({
            tiles: [
               {
                  elevation: 0,
                  src: 'tiles/ground.png',
               },
               {
                  elevation: 20,
                  src: 'tiles/overhead.png',
               },
            ],
         });
         await viewScene(args, {}, env.deps);
         return env.calls
            .filter((call) => call.name === 'drawImage' && String(call.args[0]?.src).startsWith('tiles/'))
            .map((call) => call.args[0].src)
            .sort();
      }
      expect(await tileImagesDrawn({})).toEqual([
         'tiles/ground.png',
         'tiles/overhead.png',
      ]);
      expect(await tileImagesDrawn({ tiles: 'all' })).toEqual([
         'tiles/ground.png',
         'tiles/overhead.png',
      ]);
      expect(await tileImagesDrawn({ tiles: 'ground' })).toEqual(['tiles/ground.png']);
      expect(await tileImagesDrawn({ tiles: 'none' })).toEqual([]);
   });

   it('draws a tile from another origin without CORS as its outline and still returns the view', async () => {
      /** @type {string} A tile image path on another origin that sends no CORS headers. */
      const foreignTile = 'https://assets.example/tiles/mock.png';
      /** @type {FakeEnv} A scene with one tile served from that origin. */
      const env = makeEnv({
         tiles: [
            {
               elevation: 0,
               src: foreignTile,
            },
         ],
         foreign: (src) => src === foreignTile,
      });
      /** @type {ImageResult} The view. */
      const result = await viewScene({}, {}, env.deps);
      expect(result.images).toHaveLength(1);
      expect(env.calls.some((call) => call.name === 'drawImage' && call.args[0]?.src === foreignTile)).toBe(false);
   });

   it('declares view_scene with requires dom and mutates false', async () => {
      expect(viewSceneDefinition).toMatchObject({
         name: 'view_scene',
         requires: 'dom',
         mutates: false,
      });
      expect(validateScriptDefinition(viewSceneDefinition, 'shipped').ok).toBe(true);
      /** @type {object} The value `ctx.core.viewScene` resolves. */
      const view = new ImageResult({ scene: 'SCENE00000000001' }, []);
      /** @type {import('vitest').Mock} A `ctx.core.viewScene` stand-in resolving the view. */
      const coreView = vi.fn(async () => view);
      /** @type {object} The tool arguments. */
      const args = { area: 'nw' };
      expect(await viewSceneHandler(args, { core: { viewScene: coreView } })).toBe(view);
      expect(coreView).toHaveBeenCalledWith(args);
   });
});
