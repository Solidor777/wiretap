/**
 * The core scene renderer behind `view_scene` and `ctx.core.viewScene`: it resolves the scene and level, checks
 * the background, plans the region, renders and encodes one PNG, and returns it with the legend that maps each drawn
 * label to its document id. An add-on draws its own layer through the `draw(context2d, transform)` option; a plugin
 * tool that calls `ctx.core.viewScene` must declare `requires: 'dom'`, because the view is drawn on a DOM canvas.
 */

import { ImageResult } from '~/bridge/scripts/imageResult.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { VIEW_TEXT_MAX_BYTES } from '~/bridge/scripts/viewDefinitions.js';
import { encodeWithin } from '~/bridge/view/encode.js';
import { NUMBER_PREFIXES, onLevel, viewNumbersOf } from '~/bridge/view/numbers.js';
import { planView, viewRegion } from '~/bridge/view/plan.js';
import { renderView } from '~/bridge/view/render.js';
import { loadImage, requireBackground, resolveTarget, rethrowUnreadable } from '~/bridge/view/target.js';
import { utf8Bytes } from '$shared/utf8.js';

export { VIEW_TEXT_MAX_BYTES };

/** @type {string[]} The overlay kinds in drawing and legend order. */
const OVERLAY_ORDER = [
   'walls',
   'tokens',
   'tiles',
   'lights',
];

/** @type {string[]} The overlays drawn when the arguments name none. */
const DEFAULT_OVERLAYS = [
   'walls',
   'tokens',
];

/** @type {number} The decimal factor that rounds the reported scale to 3 places. */
const SCALE_PRECISION = 1000;

/**
 * @typedef {object} ViewArgs
 * @property {string} [scene] - The scene id; default the viewed scene.
 * @property {string} [level] - The level id; default the scene's initial level.
 * @property {string} [area] - `whole` (default), `nw`, `ne`, `sw` or `se`.
 * @property {number[]} [region] - `[x, y, w, h]` in scene px; not with `area`.
 * @property {string[]} [overlays] - Any of `walls`, `tokens`, `tiles`, `lights`; default walls and tokens.
 * @property {string} [tiles] - `all` (default), `ground` or `none`: which tile images are drawn.
 */

/**
 * @typedef {object} ViewDeps
 * @property {object} game - The Foundry game, which holds the scenes.
 * @property {Document} document - The DOM document that creates the canvas and the images.
 */

/**
 * Test whether a bounding box crosses a region; touching counts.
 * @param {import('~/bridge/view/plan.js').Region} region - The scene region shown.
 * @param {number} left - The box's left edge in scene px.
 * @param {number} top - The box's top edge.
 * @param {number} right - The box's right edge.
 * @param {number} bottom - The box's bottom edge.
 * @returns {boolean} True when the box overlaps the region.
 */
function crosses(region, left, top, right, bottom) {
   return right >= region.x && left <= region.x + region.w && bottom >= region.y && top <= region.y + region.h;
}

/**
 * Test whether a numbered document shows in a region.
 * @param {object} document - The wall, token, tile or light.
 * @param {string} kind - Its kind.
 * @param {import('~/bridge/view/plan.js').Region} region - The scene region shown.
 * @param {{ size: number, distance: number }} dims - The scene dimensions.
 * @returns {boolean} True when the document's segment, box or light circle crosses the region.
 */
function shows(document, kind, region, dims) {
   if (kind === 'walls') {
      return crosses(
         region,
         Math.min(document.c[0], document.c[2]),
         Math.min(document.c[1], document.c[3]),
         Math.max(document.c[0], document.c[2]),
         Math.max(document.c[1], document.c[3]),
      );
   }
   if (kind === 'tokens') {
      return crosses(
         region,
         document.x,
         document.y,
         document.x + document.width * dims.size,
         document.y + document.height * dims.size,
      );
   }
   if (kind === 'tiles') {
      return crosses(region, document.x, document.y, document.x + document.width, document.y + document.height);
   }
   /** @type {number} The light's larger radius in scene px. */
   const radius = (Math.max(document.config.bright, document.config.dim) * dims.size) / dims.distance;
   return crosses(region, document.x - radius, document.y - radius, document.x + radius, document.y + radius);
}

/**
 * List the documents of one kind on the target level, numbered.
 * @param {import('~/bridge/view/target.js').ViewTarget} target - The resolved scene and level.
 * @param {string} kind - `walls`, `tokens`, `tiles` or `lights`.
 * @returns {{ label: string, document: object }[]} The documents with their labels, in number order.
 */
function numberedOnLevel(target, kind) {
   /** @type {object[]} The documents of the kind on the level. */
   const documents = [...target.scene[kind]].filter((document) => onLevel(document, kind, target.level, target.scene));
   /** @type {Map<string, object>} The documents by id. */
   const byId = new Map(documents.map((document) => [
      document.id,
      document,
   ]));
   return viewNumbersOf(documents, kind).map(({ label, id }) => ({
      label,
      document: byId.get(id),
   }));
}

/**
 * Load the tile images the `tiles` argument asks for, in drawing order: ascending elevation, then ascending sort.
 * A tile whose image does not load keeps a null image and is drawn as its outline. Each image is requested with CORS,
 * so an image from another origin that sends no CORS headers fails to load rather than tainting the canvas, which
 * would make the whole view unencodable.
 * @param {import('~/bridge/view/target.js').ViewTarget} target - The resolved scene and level.
 * @param {string} mode - `all`, `ground` (only tiles below the level's top elevation) or `none`.
 * @param {Document} document - The DOM document that loads the images.
 * @returns {Promise<import('~/bridge/view/render.js').TileEntry[]>} The tiles with their images.
 */
async function loadTiles(target, mode, document) {
   if (mode === 'none') {
      return [];
   }
   /** @type {object[]} The tiles on the level that the mode keeps, in drawing order. */
   const tiles = [...target.scene.tiles]
      .filter((tile) => onLevel(tile, 'tiles', target.level, target.scene))
      .filter((tile) => mode === 'all' || tile.elevation < target.level.elevation.top)
      .sort((first, second) => first.elevation - second.elevation || first.sort - second.sort);
   return Promise.all(tiles.map(async (tile) => ({
      document: tile,
      image: await loadImage(document, tile.texture.src, 'anonymous').catch(() => null),
   })));
}

/**
 * Build the text part of a view, cutting legend labels from the end until the serialized text fits
 * `VIEW_TEXT_MAX_BYTES`; `legendCut` then holds how many were removed.
 * @param {Record<string, unknown>} base - The text fields other than the legend.
 * @param {[string, string][]} entries - The legend entries, label then document id, in legend order.
 * @returns {Record<string, unknown>} The text part.
 */
function fitText(base, entries) {
   /**
    * Build the text with the first entries of the legend.
    * @param {number} kept - How many entries are kept.
    * @returns {Record<string, unknown>} The base fields, the kept legend and, when entries were cut, `legendCut`.
    */
   const textWith = (kept) => ({
      ...base,
      legend: Object.fromEntries(entries.slice(0, kept)),
      ...(kept < entries.length ? { legendCut: entries.length - kept } : {}),
   });
   if (utf8Bytes(JSON.stringify(textWith(entries.length))) <= VIEW_TEXT_MAX_BYTES) {
      return textWith(entries.length);
   }
   /** @type {number} The most entries known to fit. */
   let low = 0;
   /** @type {number} The fewest entries known not to fit. */
   let high = entries.length;
   while (high - low > 1) {
      /** @type {number} The count tried next. */
      const middle = Math.floor((low + high) / 2);
      if (utf8Bytes(JSON.stringify(textWith(middle))) <= VIEW_TEXT_MAX_BYTES) {
         low = middle;
      } else {
         high = middle;
      }
   }
   return textWith(low);
}

/**
 * Draw one scene level as a PNG with numbered overlays and a coordinate lattice.
 * @param {ViewArgs} args - The view arguments.
 * @param {{ draw?: (context2d: CanvasRenderingContext2D, transform: import('~/bridge/view/overlays.js')
 * .ViewTransform) => unknown }} [options] - `draw` adds a layer above the overlays and below the lattice; it may be
 * async.
 * @param {ViewDeps} [deps] - The game and the DOM document; the globals unless a caller passes its own.
 * @returns {Promise<ImageResult>} The text `{ scene, level, region, scale, overlays, legend }` (plus `legendCut`
 * when the legend was cut) paired with one PNG.
 * @throws {ScriptError} ARGS_CONFLICT, REGION_INVALID, SCENE_NOT_FOUND, LEVEL_NOT_FOUND, NO_BACKGROUND,
 * BACKGROUND_TRANSFORMED, BACKGROUND_UNREADABLE or VIEW_TOO_LARGE.
 */
export async function viewScene(args, options = {}, deps = {
   game: globalThis.game,
   document: globalThis.document,
}) {
   /** @type {import('~/bridge/view/target.js').ViewTarget} The scene and level drawn. */
   const target = resolveTarget(args, deps);
   /** @type {string} The background image path. */
   const src = requireBackground(target);
   /** @type {import('~/bridge/view/plan.js').Region} The scene region shown. */
   const region = viewRegion(target.rect, target.canvasSize, target.gridSize, args);
   /** @type {string[]} The overlays to draw, in drawing order. */
   const overlays = OVERLAY_ORDER.filter((kind) => (args.overlays ?? DEFAULT_OVERLAYS).includes(kind));
   /** @type {Record<string, { label: string, document: object }[]>} The drawn items of each overlay. */
   const numbers = Object.fromEntries(overlays.map((kind) => [
      kind,
      numberedOnLevel(target, kind).filter((item) => shows(item.document, kind, region, target.scene.dimensions)),
   ]));
   /** @type {HTMLImageElement} The level background. */
   const background = await loadImage(deps.document, src);
   /** @type {import('~/bridge/view/render.js').TileEntry[]} The tiles drawn. */
   const tiles = await loadTiles(target, args.tiles ?? 'all', deps.document);
   /** @type {{ data: string, factor: number }} The encoded view and its shrink factor. */
   let encoded;
   try {
      encoded = await encodeWithin((factor) => renderView({
         document: deps.document,
         target,
         region,
         plan: planView(region, factor),
         background,
         tiles,
         overlays,
         numbers,
         draw: options.draw,
      }));
   } catch (error) {
      rethrowUnreadable(error);
   }
   /** @type {Record<string, unknown>} The view's text part. */
   const text = fitText(
      {
         scene: target.scene.id,
         level: target.level.id,
         region: [
            region.x,
            region.y,
            region.w,
            region.h,
         ],
         scale: Math.round(SCALE_PRECISION / planView(region, encoded.factor).scale) / SCALE_PRECISION,
         overlays,
      },
      overlays.flatMap((kind) => numbers[kind].map((item) => [
         item.label,
         item.document.id,
      ])),
   );
   return new ImageResult(text, [
      {
         data: encoded.data,
         mimeType: 'image/png',
      },
   ]);
}

/**
 * Number the documents of one kind on a scene level, as a view labels them.
 * @param {string} [scene] - The scene id; default the viewed scene.
 * @param {string} [level] - The level id; default the scene's initial level.
 * @param {string} kind - `walls`, `tokens`, `tiles` or `lights`.
 * @returns {{ label: string, id: string }[]} The labels and document ids, in number order.
 * @throws {ScriptError} ARGS_INVALID for another kind; SCENE_NOT_FOUND or LEVEL_NOT_FOUND.
 */
export function viewNumbers(scene, level, kind) {
   if (!Object.hasOwn(NUMBER_PREFIXES, kind)) {
      throw new ScriptError('ARGS_INVALID', 'kind must be walls, tokens, tiles or lights.');
   }
   /** @type {import('~/bridge/view/target.js').ViewTarget} The scene and level. */
   const target = resolveTarget({
      scene,
      level,
   });
   return numberedOnLevel(target, kind).map(({ label, document }) => ({
      label,
      id: document.id,
   }));
}
