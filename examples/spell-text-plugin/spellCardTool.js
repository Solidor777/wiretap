/**
 * The `spell_card` plugin tool: it draws a spell Item's name and the start of its description on a canvas and returns
 * the picture as one PNG image beside a small text result. The tool runs where Wiretap has a DOM (`requires: 'dom'`),
 * so `ctx.dom.document` can create the canvas. The module imports nothing from Wiretap.
 */

/**
 * @typedef {object} SpellCardArgs
 * @property {string} uuid - The UUID of the spell Item to draw.
 */

/**
 * @typedef {object} SpellCardContext
 * @property {{ images: Function }} shape - Wiretap's result shaping helpers; `images(result, images)` pairs a result
 * with images.
 * @property {{ document: Document }} dom - The DOM Wiretap grants a `requires: 'dom'` tool.
 */

/**
 * The PNG data URL prefix; the image data Wiretap takes is the base64 text after it.
 * @type {string}
 */
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

/**
 * Card width in pixels. The card stays far below Wiretap's longest-side bound of 1,280 pixels.
 * @type {number}
 */
const CARD_WIDTH = 512;

/**
 * Card height in pixels.
 * @type {number}
 */
const CARD_HEIGHT = 256;

/**
 * Most description characters drawn on the card.
 * @type {number}
 */
const DESCRIPTION_MAX_CHARS = 200;

/**
 * Characters per drawn line; the description wraps at this width.
 * @type {number}
 */
const LINE_CHARS = 44;

/**
 * The tool definition the module passes to `api.registerTool`, without `moduleId` and `handler`. Wiretap lists it as
 * `wiretap-example-spells__spell_card`.
 * @type {Readonly<Record<string, unknown>>}
 */
export const spellCardTool = Object.freeze({
   name: 'spell_card',
   version: '1.0.0',
   description: 'Draw a spell Item as a small card image. Required: uuid (the spell Item).',
   inputSchema: {
      type: 'object',
      properties: {
         uuid: {
            type: 'string',
            minLength: 1,
            maxLength: 100,
         },
      },
      required: ['uuid'],
      additionalProperties: false,
   },
   mutates: false,
   requires: 'dom',
});

/**
 * Read the plain description text of an Item: a string, or an object with a string `value`, with any HTML tags
 * removed and whitespace collapsed. The text is only drawn on a canvas, never inserted as markup.
 * @param {unknown} description - The Item's `system.description`.
 * @returns {string} The plain text; an empty string when the description is neither form.
 */
export function plainDescription(description) {
   /** @type {unknown} The description text, whichever form the game system stores. */
   const raw = typeof description === 'object' && description !== null ? description.value : description;
   if (typeof raw !== 'string') {
      return '';
   }
   return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Split text into lines of at most `LINE_CHARS` characters, breaking at spaces where it can.
 * @param {string} text - The text to wrap.
 * @returns {string[]} The wrapped lines in order; a single word longer than the width stays whole on its own line.
 */
export function wrapLines(text) {
   /** @type {string[]} The finished lines. */
   const lines = [];
   /** @type {string} The line being built. */
   let line = '';
   for (const word of text.split(' ')) {
      if (line !== '' && line.length + 1 + word.length > LINE_CHARS) {
         lines.push(line);
         line = word;
      } else {
         line = line === '' ? word : `${line} ${word}`;
      }
   }
   if (line !== '') {
      lines.push(line);
   }
   return lines;
}

/**
 * Draw the spell card and return it as PNG image data.
 * @param {SpellCardArgs} args - The validated arguments.
 * @param {SpellCardContext} ctx - The call context Wiretap passes to the handler.
 * @returns {Promise<unknown>} The text result `{ uuid, name }` paired with one PNG image.
 */
export async function spellCardHandler(args, ctx) {
   /**
    * @type {{ name: string, system?: { description?: unknown } } | null} The spell Item, or null for an unknown UUID.
    */
   const item = await globalThis.fromUuid(args.uuid);
   if (item === null || item === undefined) {
      throw new Error(`No document has the UUID ${args.uuid}`);
   }
   /** @type {HTMLCanvasElement} The card canvas. */
   const canvas = ctx.dom.document.createElement('canvas');
   canvas.width = CARD_WIDTH;
   canvas.height = CARD_HEIGHT;
   /** @type {CanvasRenderingContext2D} The canvas drawing context. */
   const pen = canvas.getContext('2d');
   pen.fillStyle = '#f4ecd8';
   pen.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
   pen.fillStyle = '#2b1d0e';
   pen.font = 'bold 28px serif';
   pen.fillText(item.name, 16, 40);
   pen.font = '16px serif';
   /** @type {string[]} The wrapped description lines. */
   const lines = wrapLines(plainDescription(item.system?.description).slice(0, DESCRIPTION_MAX_CHARS));
   lines.forEach((line, index) => {
      pen.fillText(line, 16, 80 + index * 24);
   });
   /** @type {string} The card as base64 PNG data, without the data URL prefix. */
   const data = canvas.toDataURL('image/png').slice(PNG_DATA_URL_PREFIX.length);
   return ctx.shape.images(
      {
         uuid: args.uuid,
         name: item.name,
      },
      [
         {
            data,
            mimeType: 'image/png',
         },
      ],
   );
}
