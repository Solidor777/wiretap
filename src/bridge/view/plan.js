/**
 * The layout of a scene view: which part of the canvas it shows, how large the image is and where the coordinate
 * lattice lines fall. Adapted from Wiretap's own add-on wiretap-markup (`src/view/plan.js`).
 */

import { ScriptError } from '~/bridge/scripts/registry.js';

/** @type {number} The longest side of the whole image, margins included, in image px. */
export const VIEW_MAX_SIDE = 1280;

/** @type {number} The label band above the map, in image px. */
export const MARGIN_TOP = 20;

/** @type {number} The label band left of the map, in image px. */
export const MARGIN_LEFT = 44;

/** @type {number[]} The lattice spacings in scene px, ascending. */
export const LATTICE_STEPS = [
   10,
   20,
   25,
   50,
   100,
   200,
   250,
   500,
   1000,
   2000,
   5000,
];

/** @type {number} The most lattice lines the step aims for along the longest side. */
const LATTICE_LINES_TARGET = 12;

/** @typedef {{ x: number, y: number, w: number, h: number }} Region */

/**
 * @typedef {object} ViewPlan
 * @property {number} scale - Image px per scene px.
 * @property {number} width - The map width in image px.
 * @property {number} height - The map height in image px.
 * @property {number} imageWidth - The whole image width, the left margin included.
 * @property {number} imageHeight - The whole image height, the top margin included.
 */

/**
 * Pick the part of the canvas a view shows.
 * @param {{ sceneX: number, sceneY: number, sceneWidth: number, sceneHeight: number }} rect - The scene rectangle,
 * the canvas without its padding.
 * @param {{ width: number, height: number }} canvasSize - The canvas size, padding included.
 * @param {number} gridSize - The scene's pixels per space.
 * @param {{ area?: string, region?: number[] }} args - The view arguments; `area` defaults to `whole`.
 * @returns {Region} The region in scene coordinates.
 * @throws {ScriptError} ARGS_CONFLICT when both are given; REGION_INVALID when no area is left after clipping.
 */
export function viewRegion(rect, canvasSize, gridSize, { area, region }) {
   if (area !== undefined && region !== undefined) {
      throw new ScriptError('ARGS_CONFLICT', 'Pass area or region, not both.');
   }
   if (region !== undefined) {
      /** @type {number} The clipped left edge. */
      const left = Math.round(Math.max(0, region[0]));
      /** @type {number} The clipped top edge. */
      const top = Math.round(Math.max(0, region[1]));
      /** @type {number} The clipped right edge. */
      const right = Math.round(Math.min(canvasSize.width, region[0] + region[2]));
      /** @type {number} The clipped bottom edge. */
      const bottom = Math.round(Math.min(canvasSize.height, region[1] + region[3]));
      if (right - left <= 0 || bottom - top <= 0) {
         throw new ScriptError('REGION_INVALID', 'The region has no area inside the canvas.');
      }
      return {
         x: left,
         y: top,
         w: right - left,
         h: bottom - top,
      };
   }
   /** @type {string} The area asked for. */
   const chosen = area ?? 'whole';
   if (chosen === 'whole') {
      return {
         x: rect.sceneX,
         y: rect.sceneY,
         w: rect.sceneWidth,
         h: rect.sceneHeight,
      };
   }
   /** @type {number} The quarter width: half the rectangle plus one space, clipped to the rectangle. */
   const w = Math.min(rect.sceneWidth, rect.sceneWidth / 2 + gridSize);
   /** @type {number} The quarter height, clipped the same way. */
   const h = Math.min(rect.sceneHeight, rect.sceneHeight / 2 + gridSize);
   return {
      x: chosen.endsWith('e') ? rect.sceneX + rect.sceneWidth - w : rect.sceneX,
      y: chosen.startsWith('s') ? rect.sceneY + rect.sceneHeight - h : rect.sceneY,
      w,
      h,
   };
}

/**
 * Fit a region and its label margins into the image size bound. A view is never enlarged.
 * @param {Region} region - The region to show.
 * @param {number} [factor] - A further shrink factor, 1 or less.
 * @returns {ViewPlan} The scale, the map size and the whole image size.
 */
export function planView(region, factor = 1) {
   /** @type {number} Image px per scene px. */
   const scale = factor * Math.min(
      1,
      (VIEW_MAX_SIDE - MARGIN_LEFT) / region.w,
      (VIEW_MAX_SIDE - MARGIN_TOP) / region.h,
   );
   /** @type {number} The map width in image px. */
   const width = Math.round(region.w * scale);
   /** @type {number} The map height in image px. */
   const height = Math.round(region.h * scale);
   return {
      scale,
      width,
      height,
      imageWidth: width + MARGIN_LEFT,
      imageHeight: height + MARGIN_TOP,
   };
}

/**
 * Pick the lattice spacing: the smallest listed step of at least a twelfth of the longest side.
 * @param {Region} region - The region to show.
 * @returns {number} The spacing in scene px.
 */
export function latticeStep(region) {
   /** @type {number} The smallest acceptable spacing. */
   const wanted = Math.max(region.w, region.h) / LATTICE_LINES_TARGET;
   return LATTICE_STEPS.find((step) => step >= wanted) ?? LATTICE_STEPS[LATTICE_STEPS.length - 1];
}

/**
 * List the lattice coordinates inside a span.
 * @param {number} start - The span start in scene px.
 * @param {number} length - The span length in scene px.
 * @param {number} step - The lattice spacing in scene px.
 * @returns {number[]} The multiples of `step` from `start` to `start + length`, ascending.
 */
export function latticeLines(start, length, step) {
   /** @type {number[]} The lattice coordinates. */
   const lines = [];
   for (let value = Math.ceil(start / step) * step; value <= start + length; value += step) {
      lines.push(value);
   }
   return lines;
}
