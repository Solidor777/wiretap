/**
 * The scene and level a view draws, and its background image. Adapted from Wiretap's own add-on wiretap-markup
 * (`src/scene/target.js` and `src/scene/background.js`).
 */

import { ScriptError } from '~/bridge/scripts/registry.js';

/**
 * @typedef {object} ViewTarget
 * @property {object} scene - The Scene document.
 * @property {object} level - The Level document.
 * @property {{ sceneX: number, sceneY: number, sceneWidth: number, sceneHeight: number }} rect - The scene rectangle,
 * the canvas without its padding.
 * @property {{ width: number, height: number }} canvasSize - The canvas size, padding included.
 * @property {number} gridSize - The scene's pixels per space.
 */

/** @type {Readonly<Record<string, number | string>>} The only background placement a view can map pixels onto. */
const DEFAULT_PLACEMENT = Object.freeze({
   anchorX: 0.5,
   anchorY: 0.5,
   offsetX: 0,
   offsetY: 0,
   fit: 'fill',
   scaleX: 1,
   scaleY: 1,
   rotation: 0,
});

/**
 * Resolve the scene and level a view draws.
 * @param {{ scene?: string, level?: string }} args - The scene id (default the viewed scene) and level id (default
 * the scene's initial level).
 * @param {{ game: object }} [env] - The scope that holds `game`; the global scope unless a caller passes its own.
 * @returns {ViewTarget} The resolved scene, level and their geometry.
 * @throws {ScriptError} SCENE_NOT_FOUND or LEVEL_NOT_FOUND when the id or the default does not resolve.
 */
export function resolveTarget({ scene, level }, env = globalThis) {
   /** @type {object | undefined} The scene the view draws. */
   const sceneDocument = scene === undefined ? env.game.scenes.viewed : env.game.scenes.get(scene);
   if (!sceneDocument) {
      throw new ScriptError(
         'SCENE_NOT_FOUND',
         scene === undefined ? 'No scene is being viewed; pass scene.' : `No scene ${scene}.`,
      );
   }
   /** @type {object | undefined} The level the view draws. */
   const levelDocument = level === undefined ? sceneDocument.initialLevel : sceneDocument.levels.get(level);
   if (!levelDocument) {
      throw new ScriptError(
         'LEVEL_NOT_FOUND',
         level === undefined ? 'The scene has no level.' : `No level ${level}.`,
      );
   }
   /** @type {object} The scene dimensions. */
   const dims = sceneDocument.dimensions;
   return {
      scene: sceneDocument,
      level: levelDocument,
      rect: {
         sceneX: dims.sceneX,
         sceneY: dims.sceneY,
         sceneWidth: dims.sceneWidth,
         sceneHeight: dims.sceneHeight,
      },
      canvasSize: {
         width: dims.width,
         height: dims.height,
      },
      gridSize: dims.size,
   };
}

/**
 * Return the level's background image path after checking it sits in the default placement.
 * @param {ViewTarget} target - The resolved target.
 * @returns {string} The path of the level background image.
 * @throws {ScriptError} NO_BACKGROUND or BACKGROUND_TRANSFORMED.
 */
export function requireBackground(target) {
   /** @type {string | null | undefined} The background image path. */
   const src = target.level.background?.src;
   if (!src) {
      throw new ScriptError('NO_BACKGROUND', 'The level has no background image.');
   }
   /** @type {Record<string, number | string>} The level's background placement. */
   const textures = target.level.textures ?? {};
   for (const [field, expected] of Object.entries(DEFAULT_PLACEMENT)) {
      if (textures[field] !== expected) {
         throw new ScriptError(
            'BACKGROUND_TRANSFORMED',
            'The level background is moved, scaled, rotated or not set to fill; reset its placement.',
         );
      }
   }
   return src;
}

/**
 * Load an image through the DOM document's own image class. A stored path may be a full URL on another origin.
 * @param {Document} document - The DOM document that owns the image.
 * @param {string} src - The image path as the document stores it.
 * @param {string} [crossOrigin] - The image's `crossOrigin` mode; none when omitted. With `anonymous`, an image from
 * another origin that sends no CORS headers fails to load instead of loading and tainting the canvas it is drawn on.
 * @returns {Promise<HTMLImageElement>} The decoded image.
 * @throws {ScriptError} BACKGROUND_UNREADABLE when the image fails to load or decode.
 */
export async function loadImage(document, src, crossOrigin) {
   /** @type {HTMLImageElement} The image element. */
   const image = new document.defaultView.Image();
   if (crossOrigin !== undefined) {
      image.crossOrigin = crossOrigin;
   }
   image.src = src;
   try {
      await image.decode();
   } catch {
      throw new ScriptError('BACKGROUND_UNREADABLE', `The background image could not be loaded: ${src}`);
   }
   return image;
}

/**
 * Turn the security error a browser raises when it encodes a canvas that holds an image served from another origin
 * into a refusal; any other error is rethrown as it is.
 * @param {unknown} error - The error caught while encoding a canvas.
 * @returns {never} Never returns.
 * @throws {ScriptError} BACKGROUND_UNREADABLE for a `SecurityError`; the given error otherwise.
 */
export function rethrowUnreadable(error) {
   if (error?.name === 'SecurityError') {
      throw new ScriptError(
         'BACKGROUND_UNREADABLE',
         'An image of the view comes from another origin, so the view cannot be encoded.',
      );
   }
   throw error;
}
