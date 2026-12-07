/**
 * Draw one scene view on a canvas that is never attached to the page: the level background, the tile images, the
 * chosen numbered overlays, an add-on's own layer (the `draw` hook), then the coordinate lattice with its labels in
 * the margins. Nothing reads Foundry's `canvas` global, so a view renders where Foundry's canvas is off. Adapted from
 * Wiretap's own add-on wiretap-markup (`src/view/render.js`).
 */

import { DASH, drawLights, drawTileOutlines, drawTokens, drawWalls, TILE_COLOR } from '~/bridge/view/overlays.js';
import { latticeLines, latticeStep, MARGIN_LEFT, MARGIN_TOP } from '~/bridge/view/plan.js';

/**
 * @typedef {object} TileEntry
 * @property {object} document - The Tile document.
 * @property {HTMLImageElement | null} image - Its loaded image, or null when the image did not load.
 */

/**
 * @typedef {object} RenderInput
 * @property {Document} document - The DOM document that creates the canvas.
 * @property {import('~/bridge/view/target.js').ViewTarget} target - The resolved scene and level.
 * @property {import('~/bridge/view/plan.js').Region} region - The scene region to show.
 * @property {import('~/bridge/view/plan.js').ViewPlan} plan - The image layout.
 * @property {HTMLImageElement} background - The level background; its natural pixels fill the scene rectangle.
 * @property {TileEntry[]} tiles - The tiles to draw, in drawing order.
 * @property {string[]} overlays - The overlay kinds to draw, in drawing order.
 * @property {Record<string, import('~/bridge/view/overlays.js').OverlayItem[]>} numbers - The items of each overlay.
 * @property {(pen: CanvasRenderingContext2D, transform: import('~/bridge/view/overlays.js').ViewTransform) =>
 * unknown} [draw] - An add-on's layer, drawn above the overlays and below the lattice.
 */

/** @type {string} The fill of map area outside the scene rectangle. */
const OUTSIDE_FILL = '#999999';

/** @type {string} The lattice line colour. */
const LATTICE_COLOR = 'rgba(255, 0, 255, 0.45)';

/** @type {number} The opacity of an overhead tile's image. */
const OVERHEAD_ALPHA = 0.5;

/** @type {Readonly<Record<string, Function>>} The drawing function of each overlay kind. */
const OVERLAY_DRAWERS = Object.freeze({
   walls: drawWalls,
   tokens: drawTokens,
   tiles: drawTileOutlines,
   lights: drawLights,
});

/**
 * Build the transform from scene coordinates to image px.
 * @param {import('~/bridge/view/plan.js').Region} region - The scene region shown.
 * @param {import('~/bridge/view/plan.js').ViewPlan} plan - The image layout.
 * @returns {import('~/bridge/view/overlays.js').ViewTransform} The `toImage` mapping, the region as `[x, y, w, h]`
 * and the scale.
 */
export function transformOf(region, plan) {
   return {
      toImage: (x, y) => [
         MARGIN_LEFT + (x - region.x) * plan.scale,
         MARGIN_TOP + (y - region.y) * plan.scale,
      ],
      region: [
         region.x,
         region.y,
         region.w,
         region.h,
      ],
      scale: plan.scale,
   };
}

/**
 * Draw the part of the level background inside the region, on a grey fill for the padding.
 * @param {CanvasRenderingContext2D} pen - The drawing context, clipped to the map area.
 * @param {RenderInput} input - The render input.
 * @param {import('~/bridge/view/overlays.js').ViewTransform} transform - The scene-to-image transform.
 * @returns {void}
 */
function drawBackground(pen, input, transform) {
   /** @type {{ region: object, plan: object, background: HTMLImageElement }} The parts the phase reads. */
   const { region, plan, background } = input;
   /** @type {{ sceneX: number, sceneY: number, sceneWidth: number, sceneHeight: number }} The scene rectangle. */
   const rect = input.target.rect;
   pen.fillStyle = OUTSIDE_FILL;
   pen.fillRect(MARGIN_LEFT, MARGIN_TOP, plan.width, plan.height);
   /** @type {number} The left edge of the part of the region inside the rectangle. */
   const left = Math.max(region.x, rect.sceneX);
   /** @type {number} The top edge of that part. */
   const top = Math.max(region.y, rect.sceneY);
   /** @type {number} The right edge of that part. */
   const right = Math.min(region.x + region.w, rect.sceneX + rect.sceneWidth);
   /** @type {number} The bottom edge of that part. */
   const bottom = Math.min(region.y + region.h, rect.sceneY + rect.sceneHeight);
   if (right <= left || bottom <= top) {
      return;
   }
   /** @type {number} Natural image px per scene px, horizontally. */
   const sx = background.naturalWidth / rect.sceneWidth;
   /** @type {number} Natural image px per scene px, vertically. */
   const sy = background.naturalHeight / rect.sceneHeight;
   /** @type {[number, number]} The destination corner. */
   const [dx, dy] = transform.toImage(left, top);
   pen.drawImage(
      background,
      (left - rect.sceneX) * sx,
      (top - rect.sceneY) * sy,
      (right - left) * sx,
      (bottom - top) * sy,
      dx,
      dy,
      (right - left) * plan.scale,
      (bottom - top) * plan.scale,
   );
}

/**
 * Draw the tile images in the given order. A tile at or above the level's top elevation is overhead: its image is
 * drawn half see-through with a dashed outline. A tile whose image did not load is drawn as its outline only.
 * @param {CanvasRenderingContext2D} pen - The drawing context, clipped to the map area.
 * @param {RenderInput} input - The render input.
 * @param {import('~/bridge/view/overlays.js').ViewTransform} transform - The scene-to-image transform.
 * @returns {void}
 */
function drawTiles(pen, input, transform) {
   /** @type {number} The level's top elevation. */
   const top = input.target.level.elevation.top;
   for (const { document, image } of input.tiles) {
      /** @type {[number, number]} The tile corner in image px. */
      const [x, y] = transform.toImage(document.x, document.y);
      /** @type {number} The tile width in image px. */
      const width = document.width * transform.scale;
      /** @type {number} The tile height in image px. */
      const height = document.height * transform.scale;
      /** @type {boolean} Whether the tile is overhead. */
      const overhead = document.elevation >= top;
      pen.save();
      if (image) {
         pen.globalAlpha = overhead ? OVERHEAD_ALPHA : 1;
         pen.drawImage(image, x, y, width, height);
         pen.globalAlpha = 1;
      }
      if (overhead || !image) {
         pen.strokeStyle = TILE_COLOR;
         pen.lineWidth = 1;
         if (overhead) {
            pen.setLineDash(DASH);
         }
         pen.strokeRect(x, y, width, height);
      }
      pen.restore();
   }
}

/**
 * Draw the chosen overlays in order.
 * @param {CanvasRenderingContext2D} pen - The drawing context, clipped to the map area.
 * @param {RenderInput} input - The render input.
 * @param {import('~/bridge/view/overlays.js').ViewTransform} transform - The scene-to-image transform.
 * @returns {void}
 */
function drawOverlays(pen, input, transform) {
   for (const kind of input.overlays) {
      OVERLAY_DRAWERS[kind](pen, input.numbers[kind], transform, input.target.scene);
   }
}

/**
 * Draw the lattice lines over the map area and their scene coordinates in the margins.
 * @param {CanvasRenderingContext2D} pen - The drawing context, not clipped.
 * @param {RenderInput} input - The render input.
 * @param {import('~/bridge/view/overlays.js').ViewTransform} transform - The scene-to-image transform.
 * @returns {void}
 */
function drawLattice(pen, input, transform) {
   /** @type {{ region: object, plan: object }} The parts the phase reads. */
   const { region, plan } = input;
   /** @type {number} The lattice spacing in scene px. */
   const step = latticeStep(region);
   /** @type {number[]} The vertical lattice line coordinates. */
   const columns = latticeLines(region.x, region.w, step);
   /** @type {number[]} The horizontal lattice line coordinates. */
   const rows = latticeLines(region.y, region.h, step);
   pen.strokeStyle = LATTICE_COLOR;
   pen.lineWidth = 1;
   pen.beginPath();
   for (const x of columns) {
      /** @type {number} The line x in image px. */
      const ix = Math.round(transform.toImage(x, 0)[0]) + 0.5;
      pen.moveTo(ix, MARGIN_TOP);
      pen.lineTo(ix, MARGIN_TOP + plan.height);
   }
   for (const y of rows) {
      /** @type {number} The line y in image px. */
      const iy = Math.round(transform.toImage(0, y)[1]) + 0.5;
      pen.moveTo(MARGIN_LEFT, iy);
      pen.lineTo(MARGIN_LEFT + plan.width, iy);
   }
   pen.stroke();
   pen.fillStyle = '#000000';
   pen.font = '12px sans-serif';
   pen.textAlign = 'center';
   pen.textBaseline = 'alphabetic';
   for (const x of columns) {
      pen.fillText(String(x), transform.toImage(x, 0)[0], MARGIN_TOP - 6);
   }
   pen.textAlign = 'right';
   pen.textBaseline = 'middle';
   for (const y of rows) {
      pen.fillText(String(y), MARGIN_LEFT - 4, transform.toImage(0, y)[1]);
   }
}

/**
 * @typedef {object} RenderPhases
 * @property {typeof drawBackground} drawBackground - Draws the level background.
 * @property {typeof drawTiles} drawTiles - Draws the tile images.
 * @property {typeof drawOverlays} drawOverlays - Draws the numbered overlays.
 * @property {typeof drawLattice} drawLattice - Draws the lattice and its labels.
 */

/** @type {Readonly<RenderPhases>} The phases a view is drawn with. */
export const DEFAULT_PHASES = Object.freeze({
   drawBackground,
   drawTiles,
   drawOverlays,
   drawLattice,
});

/**
 * Draw one view on a new canvas that is never attached to the page. The background, tiles, overlays and the `draw`
 * hook are clipped to the map area; the lattice labels sit in the margins.
 * @param {RenderInput} input - What to draw.
 * @param {RenderPhases} [deps] - The drawing phases, replaceable in tests.
 * @returns {Promise<HTMLCanvasElement>} The finished canvas, sized to the plan's whole image.
 */
export async function renderView(input, deps = DEFAULT_PHASES) {
   /** @type {HTMLCanvasElement} The canvas the view is drawn on. */
   const canvas = input.document.createElement('canvas');
   canvas.width = input.plan.imageWidth;
   canvas.height = input.plan.imageHeight;
   /** @type {CanvasRenderingContext2D} The drawing context. */
   const pen = canvas.getContext('2d');
   /** @type {import('~/bridge/view/overlays.js').ViewTransform} The scene-to-image transform. */
   const transform = transformOf(input.region, input.plan);
   pen.fillStyle = '#ffffff';
   pen.fillRect(0, 0, input.plan.imageWidth, input.plan.imageHeight);
   pen.save();
   pen.beginPath();
   pen.rect(MARGIN_LEFT, MARGIN_TOP, input.plan.width, input.plan.height);
   pen.clip();
   deps.drawBackground(pen, input, transform);
   deps.drawTiles(pen, input, transform);
   deps.drawOverlays(pen, input, transform);
   if (input.draw) {
      pen.save();
      await input.draw(pen, transform);
      pen.restore();
   }
   pen.restore();
   deps.drawLattice(pen, input, transform);
   return canvas;
}
