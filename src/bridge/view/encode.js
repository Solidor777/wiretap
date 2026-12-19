/**
 * The PNG encoding of a scene view within the image size bound. Adapted from Wiretap's own add-on wiretap-markup
 * (`src/view/encode.js`).
 */

import { ScriptError } from '~/bridge/scripts/registry.js';

/** @type {number} The most base64 characters one image may hold, under the 900,000-byte result bound. */
export const IMAGE_BASE64_MAX = 880000;

/** @type {number} The factor each retry multiplies the size by. */
export const SHRINK = 0.85;

/** @type {number} The most renders one encode makes. */
export const ENCODE_TRIES = 6;

/** @type {string} The prefix of a PNG data URL; the image data is the base64 text after it. */
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

/**
 * Render and encode a view as PNG, shrinking it until the base64 text fits the budget.
 * @param {(factor: number) => Promise<{ toDataURL: (type: string) => string }>} render - Draws the view at a shrink
 * factor.
 * @param {number} [budget] - The most base64 characters allowed.
 * @param {{ code: string, message: string }} [refusal] - The error code and message thrown when no render fits.
 * @returns {Promise<{ data: string, factor: number }>} The base64 PNG data and the factor that produced it.
 * @throws {ScriptError} The refusal (VIEW_TOO_LARGE by default) when no render fits.
 */
export async function encodeWithin(
   render,
   budget = IMAGE_BASE64_MAX,
   refusal = {
      code: 'VIEW_TOO_LARGE',
      message: 'The view does not fit the image size bound; ask for a smaller region.',
   },
) {
   /** @type {number} The shrink factor of the next render. */
   let factor = 1;
   for (let attempt = 0; attempt < ENCODE_TRIES; attempt += 1) {
      /** @type {string} The base64 PNG data without its data URL prefix. */
      const data = (await render(factor)).toDataURL('image/png').slice(PNG_DATA_URL_PREFIX.length);
      if (data.length <= budget) {
         return {
            data,
            factor,
         };
      }
      factor *= SHRINK;
   }
   throw new ScriptError(refusal.code, refusal.message);
}
