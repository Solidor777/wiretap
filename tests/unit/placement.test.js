import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
   SPREAD_RINGS_MAX,
   blocksMovement,
   crossesWall,
   spreadPositions,
} from '~/bridge/scripts/placement.js';

/** @type {string} The module repository root, found as `scripts/e2e-foundry-server.mjs` finds it. */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** @type {string} The Foundry user-data directory: three levels above the module folder unless overridden. */
const dataPath = process.env.FOUNDRY_DATA_PATH ?? path.resolve(repoRoot, '..', '..', '..');

/**
 * The installed Foundry application directory, the one the e2e server launches (`scripts/e2e-foundry-server.mjs`): a
 * sibling of the data directory unless overridden.
 * @type {string}
 */
const appDir = process.env.FOUNDRY_APP_DIR ?? path.resolve(dataPath, '..', 'foundry');

/**
 * Node's own module loader, which loads Foundry's ES modules from outside the repository; the test runner's loader
 * does not resolve them by path.
 * @type {NodeJS.Require}
 */
const requireFoundry = createRequire(import.meta.url);

/**
 * Foundry's own `BaseToken` document class, loaded from the installed Foundry, so the spread's hex spaces come from
 * Foundry's real `_getHexagonalOffsets` and a change to it shows here.
 * @type {Function}
 */
const { default: BaseToken } = requireFoundry(path.join(appDir, 'common', 'documents', 'token.mjs'));

/** @type {object} Foundry's own utility functions, loaded from the installed Foundry for `BaseToken` to call. */
const foundryUtils = requireFoundry(path.join(appDir, 'common', 'utils', '_module.mjs'));

/** @type {number} Foundry's default token shape, `CONST.TOKEN_SHAPES.RECTANGLE_1` (`common/constants.mjs:1202`). */
const RECTANGLE_1 = 4;

/** @type {string} The level every test places tokens on. */
const L1 = 'LEVEL00000000001';

/** @type {{ x: number, y: number }} The spread point the wall tests orient against, left of the default wall. */
const origin = {
   x: 550,
   y: 550,
};

/** @type {object} A vertical movement-blocking wall at x = 700 on every level, with no door and both directions. */
const wall = {
   c: [
      700,
      0,
      700,
      1000,
   ],
   move: 20,
   door: 0,
   ds: 0,
   dir: 0,
   levels: [],
};

/** @type {{ x: number, y: number, width: number, height: number }} A 1000 by 1000 scene rectangle at the origin. */
const sceneRect = {
   x: 0,
   y: 0,
   width: 1000,
   height: 1000,
};

/** @type {{ width: number, height: number, shape: number }} A one-space token size with the default shape. */
const oneSpace = {
   width: 1,
   height: 1,
   shape: RECTANGLE_1,
};

/** @type {object} A fake square grid of 100 px spaces with eight neighbours per space. */
const square = {
   type: 1,
   size: 100,
   sizeX: 100,
   sizeY: 100,
   /**
    * The offset of the space holding a point.
    * @param {{ x: number, y: number }} point - A scene point.
    * @returns {{ i: number, j: number }} The row and column of its space.
    */
   getOffset: (point) => ({
      i: Math.floor(point.y / 100),
      j: Math.floor(point.x / 100),
   }),
   /**
    * The eight offsets around a space.
    * @param {{ i: number, j: number }} offset - A space.
    * @returns {Array<{ i: number, j: number }>} Its neighbours.
    */
   getAdjacentOffsets: ({ i, j }) => {
      /** @type {Array<{ i: number, j: number }>} The neighbours collected. */
      const out = [];
      for (let di = -1; di <= 1; di++) {
         for (let dj = -1; dj <= 1; dj++) {
            if (di || dj) {
               out.push({
                  i: i + di,
                  j: j + dj,
               });
            }
         }
      }
      return out;
   },
   /**
    * The top-left point of a space.
    * @param {{ i: number, j: number }} offset - A space.
    * @returns {{ x: number, y: number }} Its top-left point.
    */
   getTopLeftPoint: ({ i, j }) => ({
      x: j * 100,
      y: i * 100,
   }),
   /**
    * The centre point of a space.
    * @param {{ i: number, j: number }} offset - A space.
    * @returns {{ x: number, y: number }} Its centre.
    */
   getCenterPoint: ({ i, j }) => ({
      x: j * 100 + 50,
      y: i * 100 + 50,
   }),
};

/**
 * The six neighbour steps of an even and an odd row of the fake hex grid, whose odd rows are shifted right by half a
 * space.
 * @type {{ even: Array<[number, number]>, odd: Array<[number, number]> }}
 */
const HEX_STEPS = {
   even: [
      [0, -1],
      [0, 1],
      [-1, -1],
      [-1, 0],
      [1, -1],
      [1, 0],
   ],
   odd: [
      [0, -1],
      [0, 1],
      [-1, 0],
      [-1, 1],
      [1, 0],
      [1, 1],
   ],
};

/**
 * The height of a pointy-top hex space of grid size 100: Foundry's sizeY for row grids, 2 * size / sqrt(3)
 * (common/grid/hexagonal.mjs:836).
 * @type {number}
 */
const HEX_SIZE_Y = 200 / Math.sqrt(3);

/**
 * The distance between neighbouring rows, three quarters of the hex height (common/grid/hexagonal.mjs:838). It is less
 * than {@link HEX_SIZE_Y}, so the bounding rectangles of neighbouring rows overlap, as Foundry's hex spaces interlock.
 * @type {number}
 */
const HEX_ROW_STEP = 0.75 * HEX_SIZE_Y;

/**
 * The horizontal shift of a row of the fake hex grid.
 * @param {number} i - The row.
 * @returns {number} 50 for an odd row, else 0.
 */
const hexShift = (i) => (Math.abs(i) % 2 === 1 ? 50 : 0);

/**
 * The centre point of a space of the fake hex grid.
 * @param {{ i: number, j: number }} offset - A space.
 * @returns {{ x: number, y: number }} Its centre.
 */
const hexCenter = ({ i, j }) => ({
   x: j * 100 + hexShift(i) + 50,
   y: i * HEX_ROW_STEP + HEX_SIZE_Y / 2,
});

/**
 * A fake pointy-top hex grid of size 100 laid out as Foundry's row hex grids are: spaces 100 px wide and
 * {@link HEX_SIZE_Y} tall, rows {@link HEX_ROW_STEP} apart, odd rows shifted right by half a space, six neighbours from
 * {@link HEX_STEPS}. Foundry shifts the rows whose 1-based number is even when `even` is false
 * (`common/grid/hexagonal.mjs:316-318`), which are the odd 0-based rows, so `even` is false.
 * @type {object}
 */
const hex = {
   type: 2,
   columns: false,
   even: false,
   size: 100,
   sizeX: 100,
   sizeY: HEX_SIZE_Y,
   /**
    * The offset of the space holding a point: the space whose centre is nearest, which for regular hexagons is the
    * hexagon containing the point.
    * @param {{ x: number, y: number }} point - A scene point.
    * @returns {{ i: number, j: number }} The row and column of its space.
    */
   getOffset: (point) => {
      /** @type {number} The row whose band of row steps holds the point. */
      const row = Math.floor(point.y / HEX_ROW_STEP);
      /** @type {Array<{ i: number, j: number }>} The nearest space of that row and of the rows above and below. */
      const candidates = [
         row - 1,
         row,
         row + 1,
      ].map((i) => ({
         i,
         j: Math.round((point.x - hexShift(i) - 50) / 100),
      }));
      /**
       * The squared distance from the point to the centre of a space.
       * @param {{ i: number, j: number }} offset - A space.
       * @returns {number} The squared distance.
       */
      const distance = (offset) => {
         /** @type {{ x: number, y: number }} The centre of the space. */
         const c = hexCenter(offset);
         return (c.x - point.x) ** 2 + (c.y - point.y) ** 2;
      };
      return candidates.reduce((best, offset) => (distance(offset) < distance(best) ? offset : best));
   },
   /**
    * The six offsets around a space.
    * @param {{ i: number, j: number }} offset - A space.
    * @returns {Array<{ i: number, j: number }>} Its neighbours.
    */
   getAdjacentOffsets: ({ i, j }) => HEX_STEPS[hexShift(i) ? 'odd' : 'even'].map(([di, dj]) => ({
      i: i + di,
      j: j + dj,
   })),
   /**
    * The top-left point of the bounding rectangle of a space.
    * @param {{ i: number, j: number }} offset - A space.
    * @returns {{ x: number, y: number }} Its top-left point.
    */
   getTopLeftPoint: ({ i, j }) => ({
      x: j * 100 + hexShift(i),
      y: i * HEX_ROW_STEP,
   }),
   getCenterPoint: hexCenter,
};

/**
 * A gridless grid with a 100 px grid size; Foundry's grids set `sizeX` and `sizeY` to the size
 * (`common/grid/base.mjs:46-53`).
 * @type {{ type: number, size: number, sizeX: number, sizeY: number }}
 */
const gridless = {
   type: 0,
   size: 100,
   sizeX: 100,
   sizeY: 100,
};

/**
 * Whether two rectangles share area; rectangles that only touch along an edge do not.
 * @param {{ x: number, y: number, width: number, height: number }} a - One rectangle.
 * @param {{ x: number, y: number, width: number, height: number }} b - The other rectangle.
 * @returns {boolean} True when they overlap.
 */
function overlaps(a, b) {
   return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * A stable text key of a point, for set comparisons.
 * @param {{ x: number, y: number }} p - A position or top-left point.
 * @returns {string} The key, "x,y".
 */
const key = (p) => `${p.x},${p.y}`;

/** @type {object | undefined} The `CONST` global before the test replaced it. */
let savedConst;

/** @type {object | undefined} The `foundry` global before the test replaced it. */
let savedFoundry;

beforeEach(() => {
   savedConst = globalThis.CONST;
   savedFoundry = globalThis.foundry;
   // Foundry's values: common/constants.mjs:580, 1481, 1530, 1551, 1586.
   globalThis.CONST = {
      GRID_TYPES: {
         GRIDLESS: 0,
         SQUARE: 1,
      },
      WALL_MOVEMENT_TYPES: {
         NONE: 0,
         NORMAL: 20,
      },
      WALL_DOOR_TYPES: {
         NONE: 0,
         DOOR: 1,
         SECRET: 2,
      },
      WALL_DOOR_STATES: {
         CLOSED: 0,
         OPEN: 1,
         LOCKED: 2,
      },
      EDGE_DIRECTIONS: {
         BOTH: 0,
         LEFT: 1,
         RIGHT: 2,
      },
   };
   // Foundry's two formulas as written in common/utils/geometry.mjs:18-20 and 33-44.
   globalThis.foundry = {
      ...savedFoundry,
      documents: {
         ...savedFoundry?.documents,
         BaseToken,
      },
      utils: {
         ...savedFoundry?.utils,
         ...foundryUtils,
         orient2dFast: (a, b, c) => (a.y - c.y) * (b.x - c.x) - (a.x - c.x) * (b.y - c.y),
         lineSegmentIntersects: (a, b, c, d) => {
            /** @type {number} The orientation of C against AB. */
            const xa = globalThis.foundry.utils.orient2dFast(a, b, c);
            /** @type {number} The orientation of D against AB. */
            const xb = globalThis.foundry.utils.orient2dFast(a, b, d);
            if (!xa && !xb) {
               return false;
            }
            /** @type {boolean} Whether C and D lie on opposite sides of AB or touch it. */
            const xab = (xa * xb) <= 0;
            /** @type {boolean} Whether A and B lie on opposite sides of CD or touch it. */
            const xcd = (globalThis.foundry.utils.orient2dFast(c, d, a)
               * globalThis.foundry.utils.orient2dFast(c, d, b)) <= 0;
            return xab && xcd;
         },
      },
   };
});

afterEach(() => {
   globalThis.CONST = savedConst;
   globalThis.foundry = savedFoundry;
});

describe('spreadPositions', () => {
   it('places the first token on the space holding the point, then ring 1, nearest centre first', () => {
      const { positions } = spreadPositions({
         grid: square,
         sceneRect,
         at: origin,
         count: 5,
         size: oneSpace,
         occupied: [],
         walls: [],
         levelId: L1,
      });
      expect(positions).toHaveLength(5);
      expect(positions[0]).toEqual({
         x: 500,
         y: 500,
      });
      // The four orthogonal neighbours (centre 100 px away) come before any diagonal (141 px).
      for (const p of positions.slice(1)) {
         expect(Math.abs(p.x - 500) + Math.abs(p.y - 500)).toBe(100);
      }
   });

   it('skips a space a token already covers and the spaces placed earlier in the call', () => {
      const { positions } = spreadPositions({
         grid: square,
         sceneRect,
         at: origin,
         count: 9,
         size: oneSpace,
         occupied: [
            {
               x: 500,
               y: 500,
               width: 1,
               height: 1,
            },
         ],
         walls: [],
         levelId: L1,
      });
      expect(positions).toHaveLength(9);
      expect(positions.map(key)).not.toContain('500,500');
      expect(new Set(positions.map(key)).size).toBe(9);
   });

   it("uses the token's full size in spaces for overlap", () => {
      /** @type {{ x: number, y: number, width: number, height: number }} The token already on the scene. */
      const taken = {
         x: 600,
         y: 500,
         width: 100,
         height: 100,
      };
      const { positions } = spreadPositions({
         grid: square,
         sceneRect,
         at: origin,
         count: 4,
         size: {
            width: 2,
            height: 2,
         },
         occupied: [
            {
               x: taken.x,
               y: taken.y,
               width: 1,
               height: 1,
            },
         ],
         walls: [],
         levelId: L1,
      });
      expect(positions).toHaveLength(4);
      /** @type {Array<{ x: number, y: number, width: number, height: number }>} The 200 by 200 rectangles placed. */
      const rects = positions.map((p) => ({
         ...p,
         width: 200,
         height: 200,
      }));
      for (const [index, rect] of rects.entries()) {
         expect(overlaps(rect, taken)).toBe(false);
         for (const other of rects.slice(index + 1)) {
            expect(overlaps(rect, other)).toBe(false);
         }
      }
   });

   it('keeps every token inside the scene rectangle and reports the rest as skipped', () => {
      /** @type {{ x: number, y: number, width: number, height: number }} A 3 by 3 space scene rectangle. */
      const small = {
         x: 200,
         y: 200,
         width: 300,
         height: 300,
      };
      const result = spreadPositions({
         grid: square,
         sceneRect: small,
         at: {
            x: 350,
            y: 350,
         },
         count: 20,
         size: oneSpace,
         occupied: [],
         walls: [],
         levelId: L1,
      });
      expect(result.positions).toHaveLength(9);
      expect(result.skipped).toBe(11);
      for (const p of result.positions) {
         expect(p.x).toBeGreaterThanOrEqual(200);
         expect(p.y).toBeGreaterThanOrEqual(200);
         expect(p.x + 100).toBeLessThanOrEqual(500);
         expect(p.y + 100).toBeLessThanOrEqual(500);
      }
   });

   it('a wall between the point and a space blocks that space', () => {
      const { positions } = spreadPositions({
         grid: square,
         sceneRect,
         at: origin,
         count: 30,
         size: oneSpace,
         occupied: [],
         walls: [wall],
         levelId: L1,
      });
      expect(positions).toHaveLength(30);
      for (const p of positions) {
         expect(p.x + 50).toBeLessThan(700);
      }
   });

   it('spreads on a gridless scene over a square lattice of the grid size', () => {
      const { positions } = spreadPositions({
         grid: gridless,
         sceneRect,
         at: origin,
         count: 5,
         size: oneSpace,
         occupied: [],
         walls: [],
         levelId: L1,
      });
      expect(positions).toHaveLength(5);
      // Ring 0's top-left is the point minus half a space.
      expect(positions[0]).toEqual({
         x: 500,
         y: 500,
      });
      for (const p of positions) {
         expect(Math.abs(p.x - 500) % 100).toBe(0);
         expect(Math.abs(p.y - 500) % 100).toBe(0);
      }
      expect(new Set(positions.map(key)).size).toBe(5);
   });

   it('spreads on a hex grid by grid adjacency', () => {
      const { positions } = spreadPositions({
         grid: hex,
         sceneRect,
         at: origin,
         count: 7,
         size: oneSpace,
         occupied: [],
         walls: [],
         levelId: L1,
      });
      /** @type {{ i: number, j: number }} The hex space holding the point. */
      const home = hex.getOffset(origin);
      /** @type {string[]} The top-left points of the point's space and its six neighbours. */
      const expected = [
         home,
         ...hex.getAdjacentOffsets(home),
      ].map((offset) => key(hex.getTopLeftPoint(offset)));
      expect(positions).toHaveLength(7);
      expect(positions[0]).toEqual(hex.getTopLeftPoint(home));
      expect(positions.map(key).sort()).toEqual(expected.sort());
   });

   it('a 1x1 token on the neighbouring hex space blocks only that space', () => {
      /** @type {{ i: number, j: number }} The hex space holding the point. */
      const home = hex.getOffset(origin);
      /** @type {{ i: number, j: number }} The space east of it, where a token already stands. */
      const east = {
         i: home.i,
         j: home.j + 1,
      };
      /** @type {{ x: number, y: number, width: number, height: number }} That token's top-left and size in spaces. */
      const taken = {
         ...hex.getTopLeftPoint(east),
         ...oneSpace,
      };
      const { positions } = spreadPositions({
         grid: hex,
         sceneRect,
         at: origin,
         count: 7,
         size: oneSpace,
         occupied: [taken],
         walls: [],
         levelId: L1,
      });
      /** @type {string[]} The top-left points of the point's space and its five free neighbours. */
      const expected = [
         home,
         ...hex.getAdjacentOffsets(home).filter((offset) => offset.j !== east.j || offset.i !== east.i),
      ].map((offset) => key(hex.getTopLeftPoint(offset)));
      expect(positions).toHaveLength(7);
      expect(positions.slice(0, 6).map(key).sort()).toEqual(expected.sort());
      expect(positions.map(key)).not.toContain(key(hex.getTopLeftPoint(east)));
      expect(expected).not.toContain(key(positions[6]));
   });

   it('a 6-space tall token on a row-hex grid covers the six spaces Foundry gives it, no more', () => {
      /** @type {{ i: number, j: number }} The first space of the tall token, an odd row. */
      const first = {
         i: 1,
         j: 5,
      };
      /** @type {{ x: number, y: number }} The centre of the first space. */
      const centre = hexCenter(first);
      const { positions } = spreadPositions({
         grid: hex,
         sceneRect,
         at: hexCenter({
            i: 4,
            j: 3,
         }),
         count: 60,
         size: oneSpace,
         occupied: [
            {
               // Foundry places a 1 by 6 rectangle token with its anchor (0.25, 0.25) in its first space.
               x: centre.x - 0.25 * hex.sizeX,
               y: centre.y - 0.25 * hex.sizeY,
               width: 1,
               height: 6,
               shape: RECTANGLE_1,
            },
         ],
         walls: [],
         levelId: L1,
      });
      /** @type {string[]} The top-left points placed. */
      const placed = positions.map(key);
      // Foundry's even set for a 1 by 6 rectangle on a row grid zigzags between the first column and the next.
      for (const [row, column] of [
         [1, 5],
         [2, 6],
         [3, 5],
         [4, 6],
         [5, 5],
         [6, 6],
      ]) {
         expect(placed).not.toContain(key(hex.getTopLeftPoint({
            i: row,
            j: column,
         })));
      }
      for (const row of [2, 4, 6]) {
         expect(placed).toContain(key(hex.getTopLeftPoint({
            i: row,
            j: first.j,
         })));
      }
   });

   it('spreads around a 2x2 hex token by exactly the three spaces Foundry gives it', () => {
      /** @type {{ i: number, j: number }} The first space of the 2x2 token, an odd row. */
      const first = {
         i: 1,
         j: 5,
      };
      const { positions } = spreadPositions({
         grid: hex,
         sceneRect,
         at: hexCenter({
            i: 4,
            j: 3,
         }),
         count: 60,
         size: oneSpace,
         occupied: [
            {
               // A 2x2 rectangle's anchor is (0.5, 0.5), so Foundry places it at its first space's top-left.
               ...hex.getTopLeftPoint(first),
               width: 2,
               height: 2,
               shape: RECTANGLE_1,
            },
         ],
         walls: [],
         levelId: L1,
      });
      /** @type {string[]} The top-left points placed. */
      const placed = positions.map(key);
      for (const [row, column] of [
         [1, 5],
         [1, 6],
         [2, 6],
      ]) {
         expect(placed).not.toContain(key(hex.getTopLeftPoint({
            i: row,
            j: column,
         })));
      }
      // A 2 by 2 block of offsets would also cover row 2, column 5; Foundry's hex token does not.
      expect(placed).toContain(key(hex.getTopLeftPoint({
         i: 2,
         j: 5,
      })));
   });

   it('keeps a hex token inside the scene by its full hex height, not the grid size', () => {
      /** @type {{ x: number, y: number }} The top-left point of the space at row 9, column 4. */
      const top = hex.getTopLeftPoint({
         i: 9,
         j: 4,
      });
      const { positions } = spreadPositions({
         grid: hex,
         sceneRect: {
            x: 0,
            y: 0,
            width: 1000,
            height: top.y + HEX_SIZE_Y - 1,
         },
         at: hexCenter({
            i: 9,
            j: 4,
         }),
         count: 1,
         size: oneSpace,
         occupied: [],
         walls: [],
         levelId: L1,
      });
      // The space at the point is cut by the scene's bottom edge by Foundry's hex height, though not by the grid size.
      expect(positions).toHaveLength(1);
      expect(positions[0]).not.toEqual(top);
   });

   it('stops after 12 rings and reports the rest as skipped', () => {
      const result = spreadPositions({
         grid: square,
         sceneRect: {
            x: 0,
            y: 0,
            width: 10000,
            height: 10000,
         },
         at: {
            x: 5050,
            y: 5050,
         },
         count: 700,
         size: oneSpace,
         occupied: [],
         walls: [],
         levelId: L1,
      });
      // Rings 0 to 12 of an eight-neighbour grid hold 25 x 25 = 625 spaces.
      expect(result.positions).toHaveLength(625);
      expect(result.skipped).toBe(75);
      expect(SPREAD_RINGS_MAX).toBe(12);
   });
});

describe("Foundry's hex token offsets", () => {
   // The spread reads a hex token's spaces from this internal Foundry method; these are its answers in Foundry 14.
   it('gives a 2x2 rectangle three spaces on row and column grids, and a 1x6 rectangle a zigzag', () => {
      expect(typeof BaseToken._getHexagonalOffsets).toBe('function');
      expect(BaseToken._getHexagonalOffsets(2, 2, RECTANGLE_1, false)).toEqual({
         even: [
            {
               i: 0,
               j: 0,
            },
            {
               i: 0,
               j: 1,
            },
            {
               i: 1,
               j: 1,
            },
         ],
         odd: [
            {
               i: 0,
               j: 0,
            },
            {
               i: 0,
               j: 1,
            },
            {
               i: 1,
               j: 0,
            },
         ],
         anchor: {
            x: 0.5,
            y: 0.5,
         },
      });
      expect(BaseToken._getHexagonalOffsets(2, 2, RECTANGLE_1, true)).toEqual({
         even: [
            {
               i: 0,
               j: 0,
            },
            {
               i: 1,
               j: 0,
            },
            {
               i: 1,
               j: 1,
            },
         ],
         odd: [
            {
               i: 0,
               j: 0,
            },
            {
               i: 1,
               j: 0,
            },
            {
               i: 0,
               j: 1,
            },
         ],
         anchor: {
            x: 0.5,
            y: 0.5,
         },
      });
      /** @type {object} Foundry's offsets of a 1 by 6 rectangle on a row grid. */
      const tall = BaseToken._getHexagonalOffsets(1, 6, RECTANGLE_1, false);
      expect(tall.even.map(({ i, j }) => `${i},${j}`)).toEqual([
         '0,0',
         '1,1',
         '2,0',
         '3,1',
         '4,0',
         '5,1',
      ]);
      expect(tall.anchor).toEqual({
         x: 0.25,
         y: 0.25,
      });
   });
});

describe('blocksMovement', () => {
   it('a wall with movement NONE never blocks', () => {
      expect(blocksMovement({
         ...wall,
         move: 0,
      }, L1, origin)).toBe(false);
      expect(blocksMovement(wall, L1, origin)).toBe(true);
   });

   it('doors block when closed, locked or secret-closed and not when open', () => {
      expect(blocksMovement({
         ...wall,
         door: 1,
         ds: 0,
      }, L1, origin)).toBe(true);
      expect(blocksMovement({
         ...wall,
         door: 1,
         ds: 2,
      }, L1, origin)).toBe(true);
      expect(blocksMovement({
         ...wall,
         door: 2,
         ds: 0,
      }, L1, origin)).toBe(true);
      expect(blocksMovement({
         ...wall,
         door: 1,
         ds: 1,
      }, L1, origin)).toBe(false);
      expect(blocksMovement({
         ...wall,
         door: 2,
         ds: 1,
      }, L1, origin)).toBe(false);
   });

   it('a one-way wall blocks from its blocking side only', () => {
      // Wall c [700, 0, 700, 1000]: orient2dFast(a, b, (550, 550)) < 0, so (550, 550) is on the LEFT side.
      /** @type {{ x: number, y: number }} A point right of the wall. */
      const right = {
         x: 850,
         y: 550,
      };
      expect(blocksMovement({
         ...wall,
         dir: 1,
      }, L1, origin)).toBe(false);
      expect(blocksMovement({
         ...wall,
         dir: 2,
      }, L1, origin)).toBe(true);
      expect(blocksMovement({
         ...wall,
         dir: 1,
      }, L1, right)).toBe(true);
      expect(blocksMovement({
         ...wall,
         dir: 2,
      }, L1, right)).toBe(false);
   });

   it('a wall the spread point lies on does not block, in either direction setting', () => {
      /** @type {{ x: number, y: number }} A point on the default wall's line. */
      const onWall = {
         x: 700,
         y: 550,
      };
      for (const dir of [0, 1, 2]) {
         expect(blocksMovement({
            ...wall,
            dir,
         }, L1, onWall)).toBe(false);
      }
      expect(crossesWall(onWall, {
         x: 850,
         y: 550,
      }, [wall], L1)).toBe(false);
   });

   it('a wall on another level does not block; a wall with no levels blocks on every level', () => {
      expect(blocksMovement({
         ...wall,
         levels: ['LEVEL00000000002'],
      }, L1, origin)).toBe(false);
      expect(blocksMovement({
         ...wall,
         levels: [L1],
      }, L1, origin)).toBe(true);
      expect(blocksMovement({
         ...wall,
         levels: [],
      }, L1, origin)).toBe(true);
   });
});

describe('crossesWall', () => {
   it('crossesWall is true only when the segment meets a blocking wall', () => {
      expect(crossesWall(origin, {
         x: 850,
         y: 550,
      }, [wall], L1)).toBe(true);
      expect(crossesWall(origin, {
         x: 650,
         y: 550,
      }, [wall], L1)).toBe(false);
   });

   it('is false across a wall that meets the segment but does not block it', () => {
      /** @type {{ x: number, y: number }} A point right of the wall, so the segment from the origin meets it. */
      const right = {
         x: 850,
         y: 550,
      };
      /** @type {object[]} Walls that meet the segment and let movement through from the origin's side. */
      const passable = [
         {
            ...wall,
            move: 0,
         },
         {
            ...wall,
            door: 1,
            ds: 1,
         },
         {
            ...wall,
            levels: ['LEVEL00000000002'],
         },
         {
            ...wall,
            levels: new Set(['LEVEL00000000002']),
         },
         {
            ...wall,
            dir: 1,
         },
      ];
      for (const open of passable) {
         expect(crossesWall(origin, right, [open], L1), JSON.stringify({
            ...open,
            levels: [...open.levels],
         })).toBe(false);
      }
   });

   it('spreads past an open door', () => {
      const { positions } = spreadPositions({
         grid: square,
         sceneRect,
         at: origin,
         count: 30,
         size: oneSpace,
         occupied: [],
         walls: [
            {
               ...wall,
               door: 1,
               ds: 1,
            },
         ],
         levelId: L1,
      });
      expect(positions).toHaveLength(30);
      expect(positions.some((p) => p.x + 50 > 700)).toBe(true);
   });
});
