/**
 * The error code of a result whose images are refused on the client: not PNG, not plain base64, or too large for the
 * bridge message.
 * @type {string}
 */
export const IMAGE_LIMIT = 'IMAGE_LIMIT';

/**
 * The start of every PNG file in plain base64: the base64 of the 8-byte PNG signature (0x89 'PNG' CR LF 0x1A LF).
 * @type {string}
 */
export const PNG_BASE64_PREFIX = 'iVBORw0KGgo';

/**
 * @typedef {object} ResultImage
 * @property {string} data - The image bytes as plain base64.
 * @property {string} mimeType - The MIME type; `image/png` is the only one accepted.
 */

/**
 * A handler's result together with images to send beside it. The class marks the value so `callTool` can tell it from
 * a plain result; `callTool` checks the images and acks them as `images` beside the result.
 */
export class ImageResult {
   /**
    * Hold a result and its images; the images are copied and the instance is frozen.
    * @param {unknown} result - The plain-data result.
    * @param {ResultImage[]} images - The images; each entry is copied.
    */
   constructor(result, images) {
      /** @type {unknown} The plain-data result. */
      this.result = result;
      /** @type {ResultImage[]} The images beside the result. */
      this.images = images.map((image) => ({
         data: image.data,
         mimeType: image.mimeType,
      }));
      Object.freeze(this.images);
      Object.freeze(this);
   }
}
