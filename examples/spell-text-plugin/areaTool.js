/**
 * The `spell_area` plugin tool: it views the square of the scene around a point through Wiretap's scene renderer
 * (`ctx.core.viewScene`) and draws the spell's area as a circle on top, through the renderer's
 * `draw(context2d, transform)` option. The view is drawn on a DOM canvas, so the tool declares `requires: 'dom'`.
 * The module imports nothing from Wiretap.
 */

/**
 * @typedef {object} SpellAreaArgs
 * @property {string} [scene] - The scene id; Wiretap's default is the viewed scene.
 * @property {number} x - The area centre x in scene pixels.
 * @property {number} y - The area centre y in scene pixels.
 * @property {number} radius - The area radius in grid spaces.
 */

/**
 * @typedef {object} ViewTransform
 * @property {(x: number, y: number) => [number, number]} toImage - Maps a scene point to image pixels.
 * @property {number[]} region - The region shown, `[x, y, w, h]` in scene pixels.
 */

/**
 * The spaces of margin the view shows around the area.
 * @type {number}
 */
const MARGIN_SPACES = 1;

/**
 * The area circle's colour.
 * @type {string}
 */
const AREA_COLOR = '#e03030';

/**
 * Read the grid size of the scene the view draws.
 * @param {string | undefined} sceneId - The scene id, or undefined for the viewed scene.
 * @returns {number} The scene's pixels per grid space.
 */
function gridSizeOf(sceneId) {
   /** @type {{ dimensions: { size: number } }} The scene the view draws. */
   const scene = sceneId === undefined ? globalThis.game.scenes.viewed : globalThis.game.scenes.get(sceneId);
   return scene.dimensions.size;
}

/**
 * View the square around the point and draw the spell's area on it.
 * @param {SpellAreaArgs} args - The validated arguments.
 * @param {{ core: { viewScene: Function } }} ctx - The call context Wiretap passes to the handler.
 * @returns {Promise<unknown>} What `ctx.core.viewScene` returns: the view's text paired with one PNG.
 */
async function spellAreaHandler(args, ctx) {
   /** @type {number} The scene's pixels per grid space. */
   const size = gridSizeOf(args.scene);
   /** @type {number} The area radius in scene pixels. */
   const radius = args.radius * size;
   /** @type {number} Half the side of the square viewed, in scene pixels. */
   const half = radius + MARGIN_SPACES * size;
   return ctx.core.viewScene(
      {
         scene: args.scene,
         region: [
            args.x - half,
            args.y - half,
            2 * half,
            2 * half,
         ],
      },
      {
         /**
          * Draw the area circle above Wiretap's overlays.
          * @param {CanvasRenderingContext2D} context2d - The view's drawing context.
          * @param {ViewTransform} transform - Maps scene points to image pixels.
          * @returns {void}
          */
         draw(context2d, transform) {
            /** @type {[number, number]} The centre in image pixels. */
            const [cx, cy] = transform.toImage(args.x, args.y);
            /** @type {[number, number]} A point on the circle in image pixels. */
            const [ex] = transform.toImage(args.x + radius, args.y);
            context2d.strokeStyle = AREA_COLOR;
            context2d.lineWidth = 3;
            context2d.beginPath();
            context2d.arc(cx, cy, ex - cx, 0, 2 * Math.PI);
            context2d.stroke();
         },
      },
   );
}

/**
 * The `spell_area` tool: the definition the module passes to `api.registerTool` (with its `moduleId` and this
 * handler) and the handler. Wiretap lists it as `wiretap-example-spells__spell_area`.
 * @type {Readonly<{ definition: Readonly<Record<string, unknown>>, handler: typeof spellAreaHandler }>}
 */
export const spellAreaTool = Object.freeze({
   definition: Object.freeze({
      name: 'spell_area',
      version: '1.0.0',
      description: 'Draw a spell area on the scene. Required: x, y (centre, scene pixels), radius (grid spaces).',
      inputSchema: {
         type: 'object',
         properties: {
            scene: {
               type: 'string',
               maxLength: 100,
            },
            x: { type: 'number' },
            y: { type: 'number' },
            radius: {
               type: 'number',
               minimum: 0.5,
               maximum: 100,
            },
         },
         required: [
            'x',
            'y',
            'radius',
         ],
         additionalProperties: false,
      },
      mutates: false,
      requires: 'dom',
   }),
   handler: spellAreaHandler,
});
