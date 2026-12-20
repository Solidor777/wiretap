// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { byName, errorResult, readAckImages, textResult, toolContent } from '../../server/resultContent.ts';

/** @type {string} The message of every malformed images ack. */
const MALFORMED = 'The client acked malformed images.';

describe('readAckImages', () => {
   it('reads no images as none and refuses any other shape', () => {
      expect(readAckImages(undefined)).toEqual({
         ok: true,
         images: [],
      });
      for (const bad of [
         null,
         {},
         'x',
         [1],
         [{ data: 'a' }],
         [
            {
               data: 'a',
               mimeType: 'image/png',
               extra: 1,
            },
         ],
         [
            {
               data: 1,
               mimeType: 'image/png',
            },
         ],
      ]) {
         expect(readAckImages(bad)).toEqual({
            ok: false,
            message: MALFORMED,
         });
      }
   });

   it('reads an array of images with exactly the data and mimeType strings', () => {
      /** @type {{ data: string, mimeType: string }[]} The images of the ack. */
      const images = [
         {
            data: 'AAAA',
            mimeType: 'image/png',
         },
         {
            data: 'BBBB',
            mimeType: 'image/jpeg',
         },
      ];
      expect(readAckImages(images)).toEqual({
         ok: true,
         images,
      });
   });
});

describe('toolContent', () => {
   /** @type {{ data: string, mimeType: string }} The first image. */
   const img1 = {
      data: 'AAAA',
      mimeType: 'image/png',
   };
   /** @type {{ data: string, mimeType: string }} The second image. */
   const img2 = {
      data: 'BBBB',
      mimeType: 'image/png',
   };

   it('puts the text first and the images after it, in order', () => {
      expect(toolContent({ a: 1 }, [
         img1,
         img2,
      ])).toEqual([
         {
            type: 'text',
            text: '{"a":1}',
         },
         {
            type: 'image',
            ...img1,
         },
         {
            type: 'image',
            ...img2,
         },
      ]);
   });

   it('keeps a string result as it is and a missing result as null', () => {
      expect(toolContent('done', [])).toEqual([
         {
            type: 'text',
            text: 'done',
         },
      ]);
      expect(toolContent(undefined, [])).toEqual([
         {
            type: 'text',
            text: 'null',
         },
      ]);
   });
});

describe('textResult and errorResult', () => {
   it('build one text item, marking only the error result', () => {
      expect(textResult('done')).toEqual({
         content: [
            {
               type: 'text',
               text: 'done',
            },
         ],
      });
      expect(errorResult('CODE: message')).toEqual({
         isError: true,
         content: [
            {
               type: 'text',
               text: 'CODE: message',
            },
         ],
      });
   });
});

describe('byName', () => {
   it('orders rows by their first entry in code-unit order', () => {
      const rows = [
         [
            'b',
            'x',
            true,
         ],
         [
            'B',
            'y',
            false,
         ],
         [
            'a',
            'z',
            true,
         ],
      ];
      expect(rows.sort(byName).map((row) => row[0])).toEqual([
         'B',
         'a',
         'b',
      ]);
      expect(byName([
         'a',
         'one',
      ], [
         'a',
         'two',
      ])).toBe(0);
   });
});
