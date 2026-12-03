/**
 * The content of a tool result that carries images: the images a GM client acks beside a tool's result, checked for
 * shape only, and the MCP content items built from the result text and those images. The result enforcer
 * (`withResultBudget`) judges the image contents (type, size, count).
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

/** One content item of a tool result. */
type ContentItem = CallToolResult['content'][number];

/** One image a client acked: base64 data and its MIME type. */
export type AckImage = { data: string; mimeType: string };

/** The outcome of reading the `images` field of an ack. */
export type AckImagesOutcome = { ok: true; images: AckImage[] } | { ok: false; message: string };

/** The text of the refusal of a malformed `images` field. */
const MALFORMED_IMAGES_MESSAGE: string = 'The client acked malformed images.';

/**
 * Read the `images` field of a client ack. An absent field is no images; anything else must be an array whose every
 * entry is a plain object with exactly the string fields `data` and `mimeType`. Content checks (PNG, size, count)
 * belong to the result enforcer.
 * @param {unknown} value - The `images` field of the ack, as the client sent it.
 * @returns {AckImagesOutcome} The images, or the refusal message.
 */
export function readAckImages(value: unknown): AckImagesOutcome {
   if (value === undefined) {
      return {
         ok: true,
         images: [],
      };
   }
   // The image entries read so far.
   const images: AckImage[] = [];
   if (!Array.isArray(value)) {
      return {
         ok: false,
         message: MALFORMED_IMAGES_MESSAGE,
      };
   }
   for (const entry of value as unknown[]) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
         return {
            ok: false,
            message: MALFORMED_IMAGES_MESSAGE,
         };
      }
      // The own field names of the entry.
      const keys: string[] = Object.keys(entry);
      // The entry as a record.
      const fields: Record<string, unknown> = entry as Record<string, unknown>;
      if (
         keys.length !== 2
         || !keys.includes('data')
         || !keys.includes('mimeType')
         || typeof fields.data !== 'string'
         || typeof fields.mimeType !== 'string'
      ) {
         return {
            ok: false,
            message: MALFORMED_IMAGES_MESSAGE,
         };
      }
      images.push({
         data: fields.data,
         mimeType: fields.mimeType,
      });
   }
   return {
      ok: true,
      images,
   };
}

/**
 * Build the content of a tool result: the text item, then one image item per image, in order.
 * @param {unknown} result - The tool's result; a string is the text as it is, anything else its JSON (undefined as
 *        `null`).
 * @param {AckImage[]} images - The images acked beside the result.
 * @returns {ContentItem[]} The text item followed by the image items.
 */
export function toolContent(result: unknown, images: AckImage[]): ContentItem[] {
   return [
      {
         type: 'text',
         text: typeof result === 'string' ? result : JSON.stringify(result ?? null),
      },
      ...images.map((image: AckImage): ContentItem => ({
         type: 'image',
         data: image.data,
         mimeType: image.mimeType,
      })),
   ];
}
