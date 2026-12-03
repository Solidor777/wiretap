import { describe, it, expect } from 'vitest';
import { IMAGE_LIMIT, ImageResult, PNG_BASE64_PREFIX } from '~/bridge/scripts/imageResult.js';
import { shape } from '~/bridge/scripts/shape.js';
import { PNG_BASE64 as PNG } from './scriptFixtures.js';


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
   });
});
