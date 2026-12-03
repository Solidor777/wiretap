import { describe, it, expect } from 'vitest';
import { getBudget } from '$shared/budgets.js';
import { IMAGE_LIMIT, ImageResult, PNG_BASE64_PREFIX } from '~/bridge/scripts/imageResult.js';
import { shape } from '~/bridge/scripts/shape.js';

/** @type {string} The base64 of a PNG signature and the start of a header chunk. */
const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52));

describe('ImageResult', () => {
   it('names the PNG signature prefix and the limit code', () => {
      expect(PNG.startsWith(PNG_BASE64_PREFIX)).toBe(true);
      expect(IMAGE_LIMIT).toBe('IMAGE_LIMIT');
   });

   it('holds a frozen copy of the result and images', () => {
      /** @type {{ data: string, mimeType: string }} The caller's image. */
      const source = {
         data: PNG,
         mimeType: 'image/png',
      };
      /** @type {ImageResult} The value under test. */
      const value = shape.images({ ok: true }, [source]);
      source.data = 'changed';
      expect(value).toBeInstanceOf(ImageResult);
      expect(value.result).toEqual({ ok: true });
      expect(value.images).toEqual([
         {
            data: PNG,
            mimeType: 'image/png',
         },
      ]);
      expect(Object.isFrozen(value)).toBe(true);
      expect(Object.isFrozen(value.images)).toBe(true);
   });

   it('checks nothing itself', () => {
      expect(() => shape.images({}, [
         {
            data: 'x',
            mimeType: 'image/jpeg',
         },
      ])).not.toThrow();
      expect(getBudget('IMAGE_DATA_MAX_BYTES').value).toBe(1_000_000);
   });
});
