/**
 * The geometry of a token spread: the nearest free grid spaces to a point that a token can reach from it in a straight
 * line without crossing a wall on its level. It reads wall documents and the scene's grid class (`scene.grid`), which
 * exist without a drawn canvas, so it works in the agent browser.
 */

/** @type {number} The most breadth-first rings searched after ring 0, the space holding the spread point. */
export const SPREAD_RINGS_MAX = 12;

/**
 * @typedef {object} Point
 * @property {number} x - The horizontal scene coordinate in pixels.
 * @property {number} y - The vertical scene coordinate in pixels.
 */

/**
 * @typedef {object} Rect
 * @property {number} x - The left edge in pixels.
 * @property {number} y - The top edge in pixels.
 * @property {number} width - The width in pixels.
 * @property {number} height - The height in pixels.
 */

/**
 * @typedef {object} Offset
 * @property {number} i - The row of a grid space.
 * @property {number} j - The column of a grid space.
 */

/**
 * @typedef {object} WallData
 * @property {number[]} c - The wall's two end points, `[ax, ay, bx, by]`.
 * @property {number} move - The movement restriction, a `CONST.WALL_MOVEMENT_TYPES` value.
 * @property {number} door - The door type, a `CONST.WALL_DOOR_TYPES` value.
 * @property {number} ds - The door state, a `CONST.WALL_DOOR_STATES` value.
 * @property {number} dir - The direction, a `CONST.EDGE_DIRECTIONS` value.
 * @property {Iterable<string>} levels - The ids of the levels the wall is on; empty means every level.
 */

/**
 * @typedef {object} Candidate
 * @property {Offset} offset - The lattice offset of the candidate's first space.
 * @property {Point} topLeft - The top-left point the token would be placed at.
 * @property {Point} centre - The centre of the candidate's rectangle.
 * @property {Rect} rect - The rectangle the token would cover.
 */

/**
 * Whether a wall stops movement from a point. Mirrors Foundry's movement sweep: an edge collinear with the origin, or a
 * one-way edge whose side toward the origin equals its direction, is ignored
 * (`client/canvas/geometry/clockwise-sweep.mjs:269-276`). The side is Foundry's `Edge#orientPoint`:
 * `orient2dFast(a, b, point)` negative is LEFT, positive RIGHT and zero BOTH
 * (`client/canvas/geometry/edges/edge.mjs:238-242`).
 * @param {WallData} wall - The wall document's data.
 * @param {string} levelId - The id of the level the token is placed on.
 * @param {Point} origin - The point movement starts from.
 * @returns {boolean} True when the wall blocks movement from the origin on that level.
 */
export function blocksMovement(wall, levelId, origin) {
   if (wall.move === CONST.WALL_MOVEMENT_TYPES.NONE) {
      return false;
   }
   /** @type {string[]} The ids of the levels the wall is on. */
   const levels = [...wall.levels];
   if (levels.length > 0 && !levels.includes(levelId)) {
      return false;
   }
   if (wall.door !== CONST.WALL_DOOR_TYPES.NONE && wall.ds === CONST.WALL_DOOR_STATES.OPEN) {
      return false;
   }
   if (wall.dir !== CONST.EDGE_DIRECTIONS.BOTH) {
      /** @type {number} The orientation of the origin against the wall from its first point to its second. */
      const orientation = foundry.utils.orient2dFast({
         x: wall.c[0],
         y: wall.c[1],
      }, {
         x: wall.c[2],
         y: wall.c[3],
      }, origin);
      if (orientation === 0) {
         return false;
      }
      /** @type {number} The origin's side of the wall, a `CONST.EDGE_DIRECTIONS` value. */
      const side = orientation < 0 ? CONST.EDGE_DIRECTIONS.LEFT : CONST.EDGE_DIRECTIONS.RIGHT;
      if (side === wall.dir) {
         return false;
      }
   }
   return true;
}

/**
 * Whether the straight segment between two points meets a wall that blocks movement from the first point, tested with
 * Foundry's `foundry.utils.lineSegmentIntersects` (`common/utils/geometry.mjs:33`).
 * @param {Point} from - The point movement starts from.
 * @param {Point} to - The point movement ends at.
 * @param {WallData[]} walls - The scene's walls.
 * @param {string} levelId - The id of the level the token is placed on.
 * @returns {boolean} True when a blocking wall meets the segment.
 */
export function crossesWall(from, to, walls, levelId) {
   return walls.some((wall) => blocksMovement(wall, levelId, from) && foundry.utils.lineSegmentIntersects(from, to, {
      x: wall.c[0],
      y: wall.c[1],
   }, {
      x: wall.c[2],
      y: wall.c[3],
   }));
}

/**
 * Whether two rectangles share area; rectangles that only touch along an edge do not.
 * @param {Rect} a - One rectangle.
 * @param {Rect} b - The other rectangle.
 * @returns {boolean} True when they overlap.
 */
function overlaps(a, b) {
   return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * Whether a rectangle lies wholly inside another.
 * @param {Rect} inner - The rectangle tested.
 * @param {Rect} outer - The rectangle it must fit in.
 * @returns {boolean} True when it fits.
 */
function inside(inner, outer) {
   return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width
      && inner.y + inner.height <= outer.y + outer.height;
}

/**
 * The text key of a lattice offset, for set lookups.
 * @param {Offset} offset - A grid space.
 * @returns {string} The key, "i,j".
 */
function offsetKey({ i, j }) {
   return `${i},${j}`;
}

/**
 * The offset keys of a block of spaces starting at one space.
 * @param {Offset} first - The block's first (top-left) space.
 * @param {number} rows - The block's height in spaces.
 * @param {number} columns - The block's width in spaces.
 * @returns {string[]} The keys of every space in the block.
 */
function blockKeys(first, rows, columns) {
   /** @type {string[]} The keys collected. */
   const keys = [];
   for (let di = 0; di < rows; di++) {
      for (let dj = 0; dj < columns; dj++) {
         keys.push(offsetKey({
            i: first.i + di,
            j: first.j + dj,
         }));
      }
   }
   return keys;
}

/**
 * The size in spaces of a token whose pixel size is known: the inverse of Foundry's `TokenDocument#getSize`
 * (`common/documents/token.mjs:481-495`), which on a hex grid makes a token n spaces long `0.75 * n + 0.25` spaces
 * of pixels along the stacking axis (rows for a row grid, columns for a column grid). The result is rounded to whole
 * spaces, at least one.
 * @param {object} grid - The scene's grid.
 * @param {Rect} rect - The token's rectangle in pixels.
 * @returns {{ rows: number, columns: number }} The token's height and width in spaces.
 */
function spacesOfRect(grid, rect) {
   /** @type {number} The width in grid widths. */
   let columns = rect.width / grid.sizeX;
   /** @type {number} The height in grid heights. */
   let rows = rect.height / grid.sizeY;
   if (grid.type !== CONST.GRID_TYPES.SQUARE) {
      if (grid.columns) {
         columns = (columns - 0.25) / 0.75;
      }
      else {
         rows = (rows - 0.25) / 0.75;
      }
   }
   return {
      rows: Math.max(1, Math.round(rows)),
      columns: Math.max(1, Math.round(columns)),
   };
}

/**
 * The offset keys of the spaces a token covers on a square or hex grid: its block of spaces, starting from the space
 * that holds the centre of its first space. The centre is used, never the rectangle's corner, because on a hex grid the
 * corner of a space's bounding rectangle lies in a neighbouring space.
 * @param {object} grid - The scene's grid.
 * @param {Rect} rect - The token's rectangle in pixels.
 * @returns {string[]} The keys of the covered spaces.
 */
function coveredKeys(grid, rect) {
   /** @type {{ rows: number, columns: number }} The token's size in spaces. */
   const spaces = spacesOfRect(grid, rect);
   /** @type {Offset} The space holding the centre of the token's first space. */
   const first = grid.getOffset({
      x: rect.x + grid.sizeX / 2,
      y: rect.y + grid.sizeY / 2,
   });
   return blockKeys(first, spaces.rows, spaces.columns);
}

/**
 * Find the positions of a token spread: each token on the nearest free space reachable from the point.
 * Rings are breadth-first steps over grid adjacency (`grid.getAdjacentOffsets`) from the space holding the point
 * (`grid.getOffset`), at most {@link SPREAD_RINGS_MAX} rings after ring 0. A gridless grid has no adjacency
 * (`common/grid/gridless.mjs:58-60`), so it uses a lattice of squares of `grid.size` whose ring 0 top-left is the point
 * minus half a space, with eight neighbours each. Within a ring, candidates are ordered by the distance from the point
 * to their centre, then by `y`, then by `x`. A candidate is taken when its rectangle lies inside the scene rectangle,
 * it is free, and the segment from the point to its centre crosses no wall that blocks movement on the level. On square
 * and hex grids, free means none of the grid spaces it covers is covered by an occupied rectangle or an earlier
 * position: hex spaces interlock, so the bounding rectangles of neighbouring hex tokens overlap and a rectangle test
 * would refuse every neighbour. On a gridless scene, free means its rectangle overlaps none of them.
 * @param {object} params - The spread's inputs.
 * @param {object} params.grid - The scene's grid (`scene.grid`).
 * @param {Rect} params.sceneRect - The scene's playable rectangle.
 * @param {Point} params.at - The spread point.
 * @param {number} params.count - The number of positions wanted.
 * @param {{ width: number, height: number }} params.size - The token's size in grid spaces.
 * @param {Rect[]} params.occupied - The rectangles of the tokens already on the scene.
 * @param {WallData[]} params.walls - The scene's walls.
 * @param {string} params.levelId - The id of the level the tokens are placed on.
 * @returns {{ positions: Point[], skipped: number }} The top-left points found, nearest first, and the number of tokens
 * that found no position.
 */
export function spreadPositions({ grid, sceneRect, at, count, size, occupied, walls, levelId }) {
   /** @type {boolean} Whether the scene is gridless and uses the square lattice of its grid size. */
   const gridless = grid.type === CONST.GRID_TYPES.GRIDLESS;
   /** @type {number} The token's width in pixels. */
   const width = size.width * grid.size;
   /** @type {number} The token's height in pixels. */
   const height = size.height * grid.size;
   /** @type {{ rows: number, columns: number }} The token's size in whole spaces, for grid occupancy. */
   const spaces = {
      rows: Math.max(1, Math.round(size.height)),
      columns: Math.max(1, Math.round(size.width)),
   };
   /** @type {Point} The top-left of the gridless lattice's ring 0 square. */
   const origin = {
      x: at.x - grid.size / 2,
      y: at.y - grid.size / 2,
   };
   /** @type {Rect[]} The rectangles taken on a gridless scene: the occupied ones, then the positions chosen. */
   const takenRects = gridless ? [...occupied] : [];
   /** @type {Set<string>} The offset keys of the spaces taken on a gridded scene. */
   const takenKeys = new Set(gridless ? [] : occupied.flatMap((rect) => coveredKeys(grid, rect)));

   /**
    * The lattice neighbours of a space.
    * @param {Offset} offset - A space.
    * @returns {Offset[]} Its neighbours.
    */
   const neighbours = (offset) => {
      if (!gridless) {
         return grid.getAdjacentOffsets(offset);
      }
      /** @type {Offset[]} The eight squares around the space. */
      const out = [];
      for (let di = -1; di <= 1; di++) {
         for (let dj = -1; dj <= 1; dj++) {
            if (di !== 0 || dj !== 0) {
               out.push({
                  i: offset.i + di,
                  j: offset.j + dj,
               });
            }
         }
      }
      return out;
   };

   /**
    * The candidate a space gives.
    * @param {Offset} offset - A lattice space.
    * @returns {Candidate} Its placement rectangle and centre.
    */
   const candidateOf = (offset) => {
      /** @type {Point} The top-left point of the space. */
      const topLeft = gridless
         ? {
            x: origin.x + offset.j * grid.size,
            y: origin.y + offset.i * grid.size,
         }
         : grid.getTopLeftPoint(offset);
      return {
         offset,
         topLeft: {
            x: topLeft.x,
            y: topLeft.y,
         },
         centre: {
            x: topLeft.x + width / 2,
            y: topLeft.y + height / 2,
         },
         rect: {
            x: topLeft.x,
            y: topLeft.y,
            width,
            height,
         },
      };
   };

   /**
    * Whether a candidate is free of the tokens already there and the positions chosen.
    * @param {Candidate} candidate - The candidate tested.
    * @returns {boolean} True when nothing covers any of its space.
    */
   const isFree = (candidate) => {
      if (gridless) {
         return !takenRects.some((rect) => overlaps(rect, candidate.rect));
      }
      return blockKeys(candidate.offset, spaces.rows, spaces.columns).every((k) => !takenKeys.has(k));
   };

   /**
    * Record a chosen candidate as taken.
    * @param {Candidate} candidate - The candidate chosen.
    * @returns {void}
    */
   const take = (candidate) => {
      if (gridless) {
         takenRects.push(candidate.rect);
         return;
      }
      for (const k of blockKeys(candidate.offset, spaces.rows, spaces.columns)) {
         takenKeys.add(k);
      }
   };

   /** @type {Point[]} The positions chosen. */
   const positions = [];
   /** @type {Offset} The space holding the spread point. */
   const start = gridless
      ? {
         i: 0,
         j: 0,
      }
      : grid.getOffset(at);
   /** @type {Set<string>} The keys of the spaces reached by the breadth-first walk. */
   const seen = new Set([offsetKey(start)]);
   /** @type {Offset[]} The spaces of the current ring. */
   let ring = [start];
   for (let step = 0; step <= SPREAD_RINGS_MAX && positions.length < count; step++) {
      /** @type {Candidate[]} The ring's candidates, nearest centre first, then by y, then by x. */
      const candidates = ring.map(candidateOf).sort((a, b) => Math.hypot(a.centre.x - at.x, a.centre.y - at.y)
         - Math.hypot(b.centre.x - at.x, b.centre.y - at.y) || a.topLeft.y - b.topLeft.y || a.topLeft.x - b.topLeft.x);
      for (const candidate of candidates) {
         if (positions.length >= count) {
            break;
         }
         if (inside(candidate.rect, sceneRect) && isFree(candidate)
            && !crossesWall(at, candidate.centre, walls, levelId)) {
            take(candidate);
            positions.push(candidate.topLeft);
         }
      }
      /** @type {Offset[]} The spaces of the next ring. */
      const next = [];
      for (const offset of ring) {
         for (const neighbour of neighbours(offset)) {
            /** @type {string} The neighbour's key. */
            const k = offsetKey(neighbour);
            if (!seen.has(k)) {
               seen.add(k);
               next.push(neighbour);
            }
         }
      }
      ring = next;
   }
   return {
      positions,
      skipped: count - positions.length,
   };
}
