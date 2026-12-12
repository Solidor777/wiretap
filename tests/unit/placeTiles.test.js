import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createCallApproval } from '~/bridge/approvals/callApproval.js';
import { tileSize, tilePosition, naturalSize, placeTiles } from '~/bridge/scripts/tiles.js';
import { viewNumbers } from '~/bridge/view/viewCore.js';
import { installWriteWorld } from './mockWriteWorld.js';
import { WRITTEN_UUIDS_KEY } from '$shared/protocol.js';

vi.mock('~/bridge/view/viewCore.js', () => ({
   viewNumbers: vi.fn(),
}));

/** @type {string} The id of the mock world scene. */
const SCENE_ID = 'SCENE00000000001';

/** @type {string} The id of the level with its bottom at 10, its base at 15 and its top at 20. */
const L1 = 'LEVEL00000000001';

/** @type {string} The id of the level with no finite top. */
const L2 = 'LEVEL00000000002';

/** @type {string} The image path of the mock room art, 400 by 200 pixels. */
const ROOM = 'maps/MOCK_room.webp';

/** @type {string} The image path of a file that exists but does not decode as an image. */
const BROKEN = 'maps/MOCK_broken.webp';

/** @type {string} The image path of a file that does not exist. */
const MISSING = 'maps/MOCK_missing.webp';

/** @type {string} The id of an unrotated tile on level 1, 200 by 100 at the scene origin. */
const TILE_A = 'TILE0000000MOCKA';

/** @type {string} The id of a rotated tile on level 1. */
const TILE_ROTATED = 'TILE0000000MOCKR';

/** @type {string} The id of a tile on level 2 only. */
const TILE_OTHER_LEVEL = 'TILE0000000MOCKB';

/** @type {{ width: number, height: number }} A natural image size with a 2:1 aspect. */
const nat = {
   width: 400,
   height: 200,
};

/** @type {{ width: number, height: number }} A tile size in scene pixels. */
const size = {
   width: 200,
   height: 100,
};

/** @type {Map<string, { width: number, height: number }>} The natural size of each image that decodes, by path. */
const IMAGES = new Map([
   [
      ROOM,
      nat,
   ],
   [
      'maps/a.webp',
      nat,
   ],
]);

/** @type {Set<string>} The paths the fake server answers with a file. */
const FILES = new Set([
   ROOM,
   'maps/a.webp',
   BROKEN,
]);

/** @type {object} The `CONST` global the setup file made, restored after each test. */
let savedConst;

/** @type {object} The `game` global the setup file made, restored after each test. */
let savedGame;
/** @type {object} The foundry global before the test. */
let savedFoundry;
/** @type {object} The CONFIG global before the test. */
let savedConfig;

/** @type {object} The mock world scene. */
let scene;

/** @type {object[]} The tile data the mock scene created, in creation order. */
let created;

/** @type {boolean} Whether the mock create returns the made tiles in reverse order, as Foundry may. */
let reverseCreated = false;

/** @type {object[]} The tiles the mock scene holds, in creation order. */
let sceneTiles;

/**
 * A stand-in for the browser image class: setting `src` loads the image named in `IMAGES` and fires `load`, or
 * fires `error` for any other path; `decode` settles the same way.
 */
class FakeImage {
   /** @type {Record<string, Function[]>} The listeners added for each event type. */
   #listeners = {
      load: [],
      error: [],
   };

   /** @type {string} The path last set. */
   #src = '';

   /** @type {number} The decoded width, 0 until the image loads. */
   naturalWidth = 0;

   /** @type {number} The decoded height, 0 until the image loads. */
   naturalHeight = 0;

   /** @type {Function | null} The load handler property. */
   onload = null;

   /** @type {Function | null} The error handler property. */
   onerror = null;

   /** @type {string} The image's CORS mode. */
   crossOrigin = '';

   /**
    * Keep a function to call when the image finishes loading or fails.
    * @param {string} type - `load` or `error`.
    * @param {Function} listener - The function called with the event.
    * @returns {void}
    */
   addEventListener(type, listener) {
      this.#listeners[type]?.push(listener);
   }

   /**
    * Stop calling a function kept by `addEventListener`.
    * @param {string} type - `load` or `error`.
    * @param {Function} listener - The function to drop.
    * @returns {void}
    */
   removeEventListener(type, listener) {
      this.#listeners[type] = (this.#listeners[type] ?? []).filter((entry) => entry !== listener);
   }

   /**
    * Settle after the load, as `HTMLImageElement.decode` does.
    * @returns {Promise<void>} Resolves when the image decodes, rejects when it does not.
    */
   decode() {
      /** @type {{ width: number, height: number } | undefined} The size of the image at the current path. */
      const image = IMAGES.get(this.#src);
      return image ? Promise.resolve() : Promise.reject(new Error('The image could not be decoded.'));
   }

   /**
    * The path last set.
    * @returns {string} The path.
    */
   get src() {
      return this.#src;
   }

   /**
    * Start loading the path; the load or error event fires on a later microtask.
    * @param {string} value - The image path.
    */
   set src(value) {
      this.#src = value;
      /** @type {{ width: number, height: number } | undefined} The size of the image at the path. */
      const image = IMAGES.get(value);
      if (image) {
         this.naturalWidth = image.width;
         this.naturalHeight = image.height;
      }
      queueMicrotask(() => {
         /** @type {string} The event the load ends with. */
         const type = image ? 'load' : 'error';
         /** @type {{ type: string, target: FakeImage }} The event passed to the handlers. */
         const event = {
            type,
            target: this,
         };
         (type === 'load' ? this.onload : this.onerror)?.(event);
         for (const listener of this.#listeners[type]) {
            listener(event);
         }
      });
   }
}

/**
 * A stand-in for `fetch`: a response that is ok for a path in `FILES` and a 404 for any other.
 * @param {string} src - The requested path.
 * @returns {Promise<{ ok: boolean, status: number }>} The response.
 */
async function fakeFetch(src) {
   return FILES.has(src) ? {
      ok: true,
      status: 200,
   } : {
      ok: false,
      status: 404,
   };
}

/**
 * Build a stand-in for a Foundry collection over a live array.
 * @param {object[]} documents - The stubs the collection holds, in creation order.
 * @returns {object} The collection stand-in.
 */
function collection(documents) {
   return {
      get: (id) => documents.find((entry) => entry.id === id),
      get contents() {
         return [...documents];
      },
      get size() {
         return documents.length;
      },
      find: (test) => documents.find(test),
      filter: (test) => documents.filter(test),
      some: (test) => documents.some(test),
      map: (change) => documents.map(change),
      [Symbol.iterator]: () => documents[Symbol.iterator](),
   };
}

/**
 * Build a tile of the mock scene as Foundry stores it.
 * @param {string} id - The document id.
 * @param {string[]} levels - The level ids the tile is on; none means every level.
 * @param {number} [rotation] - The rotation in degrees.
 * @returns {object} The tile stand-in.
 */
function sceneTile(id, levels, rotation = 0) {
   return {
      id,
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      rotation,
      levels: new Set(levels),
   };
}

/**
 * Whether a tile is on a level: a tile with no levels is on every level.
 * @param {{ levels?: Iterable<string> }} tile - The tile or created tile data.
 * @param {string} level - The level id.
 * @returns {boolean} Whether the tile is on the level.
 */
function onLevel(tile, level) {
   /** @type {Set<string>} The tile's level ids. */
   const levels = new Set(tile.levels ?? []);
   return levels.size === 0 || levels.has(level);
}

/**
 * Build the mock scene holding the given tiles.
 * @param {object[]} [tiles] - The tiles already on the scene.
 * @returns {object} The scene stand-in.
 */
function makeScene(tiles = []) {
   sceneTiles = [...tiles];
   /** @type {object[]} The scene's levels. */
   const levels = [
      {
         id: L1,
         elevation: {
            bottom: 10,
            top: 20,
            base: 15,
         },
      },
      {
         id: L2,
         elevation: {
            bottom: 0,
            top: Infinity,
            base: 0,
         },
      },
   ];
   return {
      id: SCENE_ID,
      uuid: `Scene.${SCENE_ID}`,
      documentName: 'Scene',
      dimensions: {
         sceneX: 0,
         sceneY: 0,
         sceneWidth: 1000,
         sceneHeight: 1000,
         width: 1000,
         height: 1000,
         size: 100,
      },
      grid: {
         type: 1,
         size: 100,
      },
      levels: collection(levels),
      initialLevel: levels[0],
      tiles: collection(sceneTiles),
      createEmbeddedDocuments: vi.fn(async (name, data) => {
         /** @type {object[]} The documents this call creates, keeping a sent id as Foundry does with keepId. */
         const made = data.map((entry, index) => {
            /** @type {string} The id the created tile carries. */
            const id = entry._id ?? `TILE${String(created.length + index + 1).padStart(12, '0')}`;
            return {
               ...entry,
               id,
               uuid: `Scene.${SCENE_ID}.Tile.${id}`,
            };
         });
         created.push(...made);
         sceneTiles.push(...made);
         return reverseCreated ? [...made].reverse() : made;
      }),
   };
}

/**
 * Build one tile argument with the room art centred at (500, 500), two spaces wide.
 * @param {Record<string, unknown>} [more] - More tile arguments, replacing the defaults.
 * @returns {Record<string, unknown>} The tile argument.
 */
function roomTile(more = {}) {
   return {
      src: ROOM,
      at: {
         x: 500,
         y: 500,
      },
      spaces: 2,
      ...more,
   };
}

/**
 * Place the given tiles on level 1 of the mock scene.
 * @param {Record<string, unknown>[]} tiles - The tile arguments.
 * @param {string} [level] - The level id.
 * @returns {Promise<{ tiles: Array<{ id: string, label: string }> }>} The call's result.
 */
function place(tiles, level = L1) {
   return placeTiles({
      scene: SCENE_ID,
      level,
      tiles,
   });
}

beforeEach(() => {
   savedConst = globalThis.CONST;
   savedGame = globalThis.game;
   savedFoundry = globalThis.foundry;
   savedConfig = globalThis.CONFIG;
   /** @type {object} The mock write world, which gives the write guard its document classes and operators. */
   const world = installWriteWorld(vi.fn);
   // The mock world has no Tile class; the guard's create path needs only a document class with a schema, which the
   // mock Token class gives.
   globalThis.CONFIG.Tile = { documentClass: world.classes.Token };
   created = [];
   reverseCreated = false;
   scene = makeScene();
   globalThis.game = {
      ...savedGame,
      scenes: { get: vi.fn((id) => (id === SCENE_ID ? scene : undefined)) },
   };
   globalThis.CONST = {
      ...globalThis.CONST,
      OCCLUSION_MODES: {
         NONE: 0,
         FADE: 1,
         SURFACE: 2,
         RADIAL: 4,
         VISION: 8,
      },
   };
   globalThis.game.data = {
      files: {
         storages: ['data'],
         s3: null,
      },
   };
   vi.stubGlobal('fetch', vi.fn(fakeFetch));
   vi.stubGlobal('Image', FakeImage);
   vi.mocked(viewNumbers).mockReset();
   vi.mocked(viewNumbers).mockImplementation((sceneId, level) => sceneTiles
      .filter((tile) => onLevel(tile, level))
      .map((tile, index) => ({
         label: `i${index + 1}`,
         id: tile.id,
      })));
});

afterEach(() => {
   globalThis.CONST = savedConst;
   globalThis.game = savedGame;
   globalThis.foundry = savedFoundry;
   globalThis.CONFIG = savedConfig;
   vi.unstubAllGlobals();
});

describe('tileSize', () => {
   it('sizes by spaces, keeping the aspect', () => {
      expect(tileSize(nat, { spaces: 2 }, 100)).toEqual({
         width: 200,
         height: 100,
      });
      expect(tileSize({
         width: 300,
         height: 200,
      }, { spaces: 1 }, 100)).toEqual({
         width: 100,
         height: 67,
      });
   });

   it("sizes by the art's pixels per space", () => {
      expect(tileSize(nat, { pixelsPerSpace: 200 }, 100)).toEqual({
         width: 200,
         height: 100,
      });
   });

   it('sizes by width, height or both in pixels; one alone keeps the aspect', () => {
      expect(tileSize(nat, { width: 300 }, 100)).toEqual({
         width: 300,
         height: 150,
      });
      expect(tileSize(nat, { height: 50 }, 100)).toEqual({
         width: 100,
         height: 50,
      });
      expect(tileSize(nat, {
         width: 300,
         height: 300,
      }, 100)).toEqual({
         width: 300,
         height: 300,
      });
   });

   it('keeps the natural size when no size is given', () => {
      expect(tileSize(nat, {}, 100)).toEqual({
         width: 400,
         height: 200,
      });
   });
});

describe('tilePosition', () => {
   it('anchors at the centre by default, or at the top-left', () => {
      expect(tilePosition({
         at: {
            x: 500,
            y: 500,
         },
      }, size)).toEqual({
         x: 400,
         y: 450,
      });
      expect(tilePosition({
         at: {
            x: 500,
            y: 500,
         },
         anchor: 'topLeft',
      }, size)).toEqual({
         x: 500,
         y: 500,
      });
   });

   it('places next to a tile edge to edge, top or left edges aligned', () => {
      /** @type {{ x: number, y: number, width: number, height: number, rotation: number }} The neighbour tile. */
      const n = {
         x: 0,
         y: 0,
         width: 200,
         height: 100,
         rotation: 0,
      };
      /** @type {{ width: number, height: number }} The size of the placed tile. */
      const small = {
         width: 50,
         height: 60,
      };
      expect(tilePosition({ next: { side: 'right' } }, small, n)).toEqual({
         x: 200,
         y: 0,
      });
      expect(tilePosition({ next: { side: 'left' } }, small, n)).toEqual({
         x: -50,
         y: 0,
      });
      expect(tilePosition({ next: { side: 'bottom' } }, small, n)).toEqual({
         x: 0,
         y: 100,
      });
      expect(tilePosition({ next: { side: 'top' } }, small, n)).toEqual({
         x: 0,
         y: -60,
      });
   });
});

describe('placeTiles refusals', () => {
   it('refuses next against a rotated tile', async () => {
      scene = makeScene([sceneTile(TILE_ROTATED, [L1], 45)]);
      await expect(place([
         {
            src: ROOM,
            next: {
               tile: TILE_ROTATED,
               side: 'right',
            },
         },
      ])).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses at with next', async () => {
      scene = makeScene([sceneTile(TILE_A, [L1])]);
      await expect(place([
         roomTile({
            next: {
               tile: TILE_A,
               side: 'right',
            },
         }),
      ])).rejects.toMatchObject({
         code: 'ARGS_INVALID',
         message: 'at and next exclude each other.',
      });
      await expect(place([{ src: ROOM }])).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses more than one size form and a next tile that is not on the level', async () => {
      scene = makeScene([sceneTile(TILE_OTHER_LEVEL, [L2])]);
      await expect(place([roomTile({ width: 300 })])).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      await expect(place([roomTile({ pixelsPerSpace: 200 })])).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      await expect(place([
         {
            src: ROOM,
            next: {
               tile: TILE_OTHER_LEVEL,
               side: 'right',
            },
         },
      ])).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses an overhead tile on a level with no finite top', async () => {
      await expect(place([roomTile({ layer: 'overhead' })], L2)).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });
});

describe('placeTiles layers', () => {
   it('puts ground tiles at the level base with no occlusion', async () => {
      await place([roomTile()]);
      expect(created[0]).toMatchObject({
         elevation: 15,
         levels: [L1],
         occlusion: { modes: [] },
      });
   });

   it('puts overhead tiles at the level top, fading by default', async () => {
      await place([roomTile({ layer: 'overhead' })]);
      expect(created[0]).toMatchObject({
         elevation: 20,
         levels: [L1],
         occlusion: { modes: [1] },
      });
   });

   it('maps radial, vision and none to their occlusion modes', async () => {
      await place([
         roomTile({
            layer: 'overhead',
            occlusion: 'radial',
         }),
         roomTile({
            layer: 'overhead',
            occlusion: 'vision',
         }),
         roomTile({
            layer: 'overhead',
            occlusion: 'none',
         }),
      ]);
      expect(created.map((tile) => tile.occlusion.modes)).toEqual([
         [4],
         [8],
         [],
      ]);
   });
});

describe('placeTiles creation and result', () => {
   it('creates every tile in one createEmbeddedDocuments call with src, size, position, rotation and hidden',
      async () => {
         await place([
            roomTile(),
            roomTile({
               rotation: 90,
               hidden: true,
            }),
         ]);
         expect(scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
         expect(scene.createEmbeddedDocuments.mock.calls[0][0]).toBe('Tile');
         expect(scene.createEmbeddedDocuments.mock.calls[0][1]).toHaveLength(2);
         expect(created[0]).toMatchObject({
            texture: { src: ROOM },
            width: 200,
            height: 100,
            x: 400,
            y: 450,
            rotation: 0,
            hidden: false,
         });
         expect(created[1]).toMatchObject({
            rotation: 90,
            hidden: true,
         });
      });

   it('resolves next by tile view number or id', async () => {
      scene = makeScene([sceneTile(TILE_A, [L1])]);
      /** @type {{ tiles: Array<{ id: string, label: string }> }} The call's result. */
      const result = await place([
         {
            src: ROOM,
            next: {
               tile: 'i1',
               side: 'right',
            },
            pixelsPerSpace: 400,
         },
         {
            src: ROOM,
            next: {
               tile: TILE_A,
               side: 'bottom',
            },
            pixelsPerSpace: 400,
         },
      ]);
      expect(created[0]).toMatchObject({
         x: 200,
         y: 0,
         width: 100,
         height: 50,
      });
      expect(created[1]).toMatchObject({
         x: 0,
         y: 100,
      });
      expect(result.tiles).toEqual([
         {
            id: created[0].id,
            label: 'i2',
         },
         {
            id: created[1].id,
            label: 'i3',
         },
      ]);
   });

   it('lists the created tile ids and view numbers', async () => {
      /** @type {{ tiles: Array<{ id: string, label: string }> }} The call's result. */
      const result = await place([roomTile()]);
      expect(viewNumbers).toHaveBeenCalledWith(SCENE_ID, L1, 'tiles');
      expect(result.tiles).toEqual([
         {
            id: created[0].id,
            label: 'i1',
         },
      ]);
   });

   it('creates nothing when the call is cancelled before the write', async () => {
      /** @type {{ stopIfCancelled: () => never }} The approval of a call that has been cancelled. */
      const approval = {
         stopIfCancelled: () => {
            throw Object.assign(new Error('The call was cancelled; nothing more was written.'), {
               code: 'APPROVAL_DENIED',
            });
         },
      };
      await expect(placeTiles({
         scene: SCENE_ID,
         level: L1,
         tiles: [roomTile()],
         approval,
      })).rejects.toMatchObject({ code: 'APPROVAL_DENIED' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('lists the uuid of every tile it creates under the write log key', async () => {
      /** @type {Record<string, unknown>} The call's result. */
      const result = await place([
         roomTile(),
         roomTile({
            at: {
               x: 800,
               y: 800,
            },
         }),
      ]);
      expect(result[WRITTEN_UUIDS_KEY]).toEqual(created.map((tile) => `Scene.${SCENE_ID}.Tile.${tile.id}`));
      expect(result[WRITTEN_UUIDS_KEY]).toHaveLength(2);
   });

   it('lists the tiles in argument order when Foundry returns them in another order', async () => {
      reverseCreated = true;
      /** @type {{ tiles: Array<{ id: string, label: string }> }} The call's result. */
      const result = await place([
         roomTile(),
         roomTile({
            x: 100,
            y: 100,
         }),
      ]);
      expect(scene.createEmbeddedDocuments).toHaveBeenCalledWith('Tile', expect.any(Array), expect.objectContaining({
         keepId: true,
      }));
      expect(created.map((tile) => tile._id)).toEqual([
         expect.stringMatching(/^[A-Za-z0-9]{16}$/),
         expect.stringMatching(/^[A-Za-z0-9]{16}$/),
      ]);
      expect(result.tiles.map((tile) => tile.id)).toEqual(created.map((tile) => tile._id));
   });

   it('reports WRITE_NOT_APPLIED when Foundry creates fewer tiles than asked', async () => {
      scene.createEmbeddedDocuments.mockImplementationOnce(async () => []);
      await expect(place([roomTile()])).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
   });
});

describe('placeTiles written documents', () => {
   it('records the tiles Foundry created when it creates fewer than asked', async () => {
      /** @type {Set<string>} The uuids the call records as written. */
      const written = new Set();
      scene.createEmbeddedDocuments.mockImplementationOnce(async () => [{ uuid: `Scene.${SCENE_ID}.Tile.${TILE_A}` }]);
      await expect(placeTiles({
         scene: SCENE_ID,
         level: L1,
         tiles: [
            roomTile(),
            roomTile(),
         ],
         approval: createCallApproval({ written }),
      })).rejects.toMatchObject({ code: 'WRITE_NOT_APPLIED' });
      expect([...written]).toEqual([`Scene.${SCENE_ID}.Tile.${TILE_A}`]);
   });
});

describe('placeTiles image addresses', () => {
   /** @type {string} A bucket the mock world's S3 storage lists. */
   const BUCKET = 'mock-bucket';

   /** @type {string} The image of the mock room art in the bucket, addressed with the bucket in the host name. */
   const S3_HOSTED = `https://${BUCKET}.s3.example.com/maps/room.webp`;

   /** @type {string} The same image addressed with the bucket in the path. */
   const S3_PATH = `https://s3.example.com/${BUCKET}/maps/room.webp`;

   /** @type {Function} The fetch stand-in, watched for calls. */
   let fetchSpy;

   /** @type {Function} The image class stand-in, watched for loads. */
   let imageSpy;

   beforeEach(() => {
      fetchSpy = vi.fn(fakeFetch);
      vi.stubGlobal('fetch', fetchSpy);
      imageSpy = vi.fn(function makeImage() {
         return new FakeImage();
      });
      vi.stubGlobal('Image', imageSpy);
      globalThis.game.data = {
         files: {
            storages: [
               'data',
               's3',
            ],
            s3: {
               endpoint: {
                  host: 's3.example.com',
                  hostname: 's3.example.com',
                  protocol: 'https:',
                  pathname: '/',
               },
               buckets: [BUCKET],
            },
         },
      };
      for (const src of [
         S3_HOSTED,
         S3_PATH,
      ]) {
         FILES.add(src);
         IMAGES.set(src, nat);
      }
   });

   afterEach(() => {
      for (const src of [
         S3_HOSTED,
         S3_PATH,
      ]) {
         FILES.delete(src);
         IMAGES.delete(src);
      }
   });

   it('refuses an outside address and a local-network address before any fetch or image load', async () => {
      for (const src of [
         'https://images.example.com/room.webp',
         'http://192.168.1.20/room.webp',
      ]) {
         await expect(place([roomTile({ src })])).rejects.toMatchObject({
            code: 'ARGS_INVALID',
            message: expect.stringContaining("a file in the Foundry data or the world's S3 storage"),
         });
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(imageSpy).not.toHaveBeenCalled();
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses a protocol-relative address, another scheme and a bucket the storage does not list', async () => {
      for (const src of [
         '//images.example.com/room.webp',
         '\\\\images.example.com/room.webp',
         'ftp://images.example.com/room.webp',
         'https://other-bucket.s3.example.com/maps/room.webp',
         'http://mock-bucket.s3.example.com/maps/room.webp',
         'http:evil.example/x.png',
         'http:/evil.example/x.png',
         'HTTP:evil.example/x',
      ]) {
         await expect(place([roomTile({ src })])).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      }
      expect(fetchSpy).not.toHaveBeenCalled();
   });

   it('refuses a later tile with an outside address before the first tile is read', async () => {
      await expect(place([
         roomTile(),
         roomTile({ src: 'https://images.example.com/room.webp' }),
      ])).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(fetchSpy).not.toHaveBeenCalled();
   });

   it('places a user-data path and an image of a configured S3 bucket in either address form', async () => {
      /** @type {{ tiles: Array<{ id: string, label: string }> }} The placed tiles' ids and view numbers. */
      const result = await place([
         roomTile(),
         roomTile({ src: S3_HOSTED }),
         roomTile({ src: S3_PATH }),
      ]);
      expect(result.tiles).toHaveLength(3);
      expect(created.map((tile) => tile.texture.src)).toEqual([
         ROOM,
         S3_HOSTED,
         S3_PATH,
      ]);
   });

   it('refuses a path-style S3 address whose dot segments leave the bucket, before any fetch', async () => {
      for (const src of [
         `https://s3.example.com/${BUCKET}/../other-bucket/x.png`,
         `https://s3.example.com/${BUCKET}/%2e%2e/other-bucket/x.png`,
         `https://s3.example.com/${BUCKET}/%2E%2E/other-bucket/x.png`,
      ]) {
         await expect(place([roomTile({ src })])).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(imageSpy).not.toHaveBeenCalled();
   });

   it('refuses an S3 address in either form whose dot segments leave the endpoint path, before any fetch', async () => {
      globalThis.game.data.files.s3.endpoint.pathname = '/store/';
      for (const src of [
         `https://${BUCKET}.s3.example.com/store/../x.png`,
         `https://${BUCKET}.s3.example.com/store/%2e%2e/x.png`,
         `https://${BUCKET}.s3.example.com/store/%2E%2E/x.png`,
         `https://s3.example.com/${BUCKET}/store/../../other-bucket/store/x.png`,
         `https://s3.example.com/${BUCKET}/store/%2e%2e/%2e%2e/other-bucket/store/x.png`,
         `https://s3.example.com/${BUCKET}/store/%2E%2E/%2E%2E/other-bucket/store/x.png`,
      ]) {
         await expect(place([roomTile({ src })])).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(imageSpy).not.toHaveBeenCalled();
   });

   it('refuses an S3-like address when the world has no S3 storage', async () => {
      globalThis.game.data.files.s3 = null;
      await expect(place([roomTile({ src: S3_HOSTED })])).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(fetchSpy).not.toHaveBeenCalled();
   });
});

describe('naturalSize', () => {
   it('reads the natural size by loading the image', async () => {
      /** @type {{ fetch: Function, Image: typeof FakeImage }} The injected browser dependencies. */
      const deps = {
         fetch: vi.fn(fakeFetch),
         Image: FakeImage,
      };
      expect(await naturalSize('maps/a.webp', deps)).toEqual({
         width: 400,
         height: 200,
      });
      expect(deps.fetch).toHaveBeenCalledWith('maps/a.webp', expect.objectContaining({ method: 'HEAD' }));
   });

   it('reports a missing file as FILE_NOT_FOUND and an unreadable one as IMAGE_UNREADABLE', async () => {
      /** @type {{ fetch: Function, Image: typeof FakeImage }} The injected browser dependencies. */
      const deps = {
         fetch: vi.fn(fakeFetch),
         Image: FakeImage,
      };
      await expect(naturalSize(MISSING, deps)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
      await expect(naturalSize(ROOM, {
         fetch: vi.fn(async () => {
            throw new TypeError('Failed to fetch');
         }),
         Image: FakeImage,
      })).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
      await expect(naturalSize(BROKEN, deps)).rejects.toMatchObject({ code: 'IMAGE_UNREADABLE' });
   });

   it('reports a missing tile image from placeTiles and creates nothing', async () => {
      await expect(place([roomTile({ src: MISSING })])).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });

   it('refuses a data URI as a tile image before any fetch or image load', async () => {
      /** @type {Function} The fetch stand-in, watched for calls. */
      const fetchSpy = vi.fn(fakeFetch);
      vi.stubGlobal('fetch', fetchSpy);
      await expect(place([roomTile({ src: 'data:image/png;base64,AAAA' })])).rejects.toMatchObject({
         code: 'ARGS_INVALID',
      });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
   });
});
