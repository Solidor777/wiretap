/**
 * The numbered overlays of a scene view: walls, tokens, tile outlines and lights, each drawn with its label. Every
 * function takes the overlay items `{ label, document }`, the scene-to-image transform and the scene (for the grid
 * size and distance), and draws on the given 2D context.
 */

import { KIND_COLORS, wallKind } from '~/bridge/view/walls.js';

/**
 * @typedef {object} ViewTransform
 * @property {(x: number, y: number) => [number, number]} toImage - Maps a scene point to image px.
 * @property {number[]} region - The region shown, `[x, y, w, h]` in scene px.
 * @property {number} scale - Image px per scene px.
 */

/** @typedef {{ label: string, document: object }} OverlayItem */

/** @type {number} The line width of a wall, in image px. */
const WALL_WIDTH = 3;

/** @type {number} The line width of a token, tile or light outline, in image px. */
const OUTLINE_WIDTH = 2;

/** @type {string} The colour of a token circle. */
const TOKEN_COLOR = '#ff8000';

/** @type {string} The colour of a tile outline. */
export const TILE_COLOR = '#00a0a0';

/** @type {string} The colour of a light that is on. */
const LIGHT_COLOR = '#ffc000';

/** @type {string} The colour of a light that is off (hidden). */
const LIGHT_OFF_COLOR = '#808080';

/** @type {number[]} The dash pattern of a dim light circle and an overhead tile outline, in image px. */
export const DASH = [
   6,
   4,
];

/** @type {number} The most name characters a token label shows. */
const TOKEN_NAME_MAX_CHARS = 24;

/**
 * Draw a label on a white box centred on a point.
 * @param {CanvasRenderingContext2D} pen - The drawing context.
 * @param {string} text - The label text drawn in the box.
 * @param {number} x - The centre x in image px.
 * @param {number} y - The centre y in image px.
 * @returns {void}
 */
function drawLabel(pen, text, x, y) {
   pen.font = 'bold 11px sans-serif';
   pen.textAlign = 'center';
   pen.textBaseline = 'middle';
   /** @type {number} The box width. */
   const width = pen.measureText(text).width + 4;
   pen.fillStyle = '#ffffff';
   pen.fillRect(x - width / 2, y - 7, width, 14);
   pen.fillStyle = '#000000';
   pen.fillText(text, x, y);
}

/**
 * Stroke a circle.
 * @param {CanvasRenderingContext2D} pen - The drawing context.
 * @param {number} x - The centre x in image px.
 * @param {number} y - The centre y in image px.
 * @param {number} radius - The radius in image px.
 * @returns {void}
 */
function strokeCircle(pen, x, y, radius) {
   pen.beginPath();
   pen.arc(x, y, radius, 0, 2 * Math.PI);
   pen.stroke();
}

/**
 * Draw walls coloured by kind, then their labels at each wall's middle.
 * @param {CanvasRenderingContext2D} pen - The drawing context.
 * @param {OverlayItem[]} items - The numbered walls.
 * @param {ViewTransform} transform - The scene-to-image transform.
 * @returns {void}
 */
export function drawWalls(pen, items, transform) {
   pen.lineWidth = WALL_WIDTH;
   for (const { document } of items) {
      /** @type {[number, number]} The wall start in image px. */
      const [x1, y1] = transform.toImage(document.c[0], document.c[1]);
      /** @type {[number, number]} The wall end in image px. */
      const [x2, y2] = transform.toImage(document.c[2], document.c[3]);
      pen.strokeStyle = KIND_COLORS[wallKind(document)];
      pen.beginPath();
      pen.moveTo(x1, y1);
      pen.lineTo(x2, y2);
      pen.stroke();
   }
   for (const { label, document } of items) {
      /** @type {[number, number]} The wall middle in image px. */
      const middle = transform.toImage((document.c[0] + document.c[2]) / 2, (document.c[1] + document.c[3]) / 2);
      drawLabel(pen, label, ...middle);
   }
}

/**
 * Draw tokens as circles at their centres, labelled with the number and the name; a hidden token's label says so.
 * @param {CanvasRenderingContext2D} pen - The drawing context.
 * @param {OverlayItem[]} items - The numbered tokens; `width` and `height` are in spaces.
 * @param {ViewTransform} transform - The scene-to-image transform.
 * @param {{ dimensions: { size: number } }} scene - The scene; its grid size turns spaces into scene px.
 * @returns {void}
 */
export function drawTokens(pen, items, transform, scene) {
   /** @type {number} Scene px per space. */
   const size = scene.dimensions.size;
   pen.lineWidth = OUTLINE_WIDTH;
   pen.strokeStyle = TOKEN_COLOR;
   for (const { label, document } of items) {
      /** @type {[number, number]} The token centre in image px. */
      const [x, y] = transform.toImage(
         document.x + (document.width * size) / 2,
         document.y + (document.height * size) / 2,
      );
      strokeCircle(pen, x, y, (Math.min(document.width, document.height) * size * transform.scale) / 2);
      /** @type {string} The number, the cut name and the hidden mark. */
      const text = `${label} ${document.name.slice(0, TOKEN_NAME_MAX_CHARS)}${document.hidden ? ' (hidden)' : ''}`;
      drawLabel(pen, text, x, y);
   }
}

/**
 * Draw tile outlines with their labels at each tile's centre.
 * @param {CanvasRenderingContext2D} pen - The drawing context.
 * @param {OverlayItem[]} items - The numbered tiles; `x`, `y`, `width` and `height` are in scene px.
 * @param {ViewTransform} transform - The scene-to-image transform.
 * @returns {void}
 */
export function drawTileOutlines(pen, items, transform) {
   pen.lineWidth = OUTLINE_WIDTH;
   pen.strokeStyle = TILE_COLOR;
   for (const { label, document } of items) {
      /** @type {[number, number]} The tile corner in image px. */
      const [x, y] = transform.toImage(document.x, document.y);
      pen.strokeRect(x, y, document.width * transform.scale, document.height * transform.scale);
      drawLabel(pen, label, x + (document.width * transform.scale) / 2, y + (document.height * transform.scale) / 2);
   }
}

/**
 * Draw lights as a solid bright circle and a dashed dim circle with the label at the centre; a light that is off
 * (hidden) is drawn grey.
 * @param {CanvasRenderingContext2D} pen - The drawing context.
 * @param {OverlayItem[]} items - The numbered lights; `config.bright` and `config.dim` are in distance units.
 * @param {ViewTransform} transform - The scene-to-image transform.
 * @param {{ dimensions: { size: number, distance: number } }} scene - The scene; its grid size and distance turn
 * distance units into scene px.
 * @returns {void}
 */
export function drawLights(pen, items, transform, scene) {
   /** @type {number} Image px per distance unit. */
   const perUnit = (scene.dimensions.size / scene.dimensions.distance) * transform.scale;
   pen.lineWidth = OUTLINE_WIDTH;
   for (const { label, document } of items) {
      /** @type {[number, number]} The light centre in image px. */
      const [x, y] = transform.toImage(document.x, document.y);
      pen.strokeStyle = document.hidden ? LIGHT_OFF_COLOR : LIGHT_COLOR;
      strokeCircle(pen, x, y, document.config.bright * perUnit);
      pen.setLineDash(DASH);
      strokeCircle(pen, x, y, document.config.dim * perUnit);
      pen.setLineDash([]);
      drawLabel(pen, label, x, y);
   }
}
