import { describe, it, expect } from 'vitest';
import { MARGIN_LEFT, MARGIN_TOP, VIEW_MAX_SIDE, planView, viewRegion } from '../../src/bridge/view/plan.js';

/** @type {{ sceneX: number, sceneY: number, sceneWidth: number, sceneHeight: number }} A padded 1000 x 800 scene. */
const rect = {
   sceneX: 100,
   sceneY: 100,
   sceneWidth: 1000,
   sceneHeight: 800,
};

/** @type {{ width: number, height: number }} The canvas around the scene rectangle, padding included. */
const canvasSize = {
   width: 1200,
   height: 1000,
};

/**
 * Run a function and return the code of the error it throws.
 * @param {() => unknown} run - The call expected to throw.
 * @returns {string | undefined} The thrown error's code, or undefined when nothing is thrown.
 */
function codeOf(run) {
   try {
      run();
   } catch (error) {
      return error.code;
   }
   return undefined;
}

describe('viewRegion', () => {
   it('whole is the scene rectangle without padding', () => {
      expect(viewRegion(rect, canvasSize, 100, { area: 'whole' })).toEqual({
         x: 100,
         y: 100,
         w: 1000,
         h: 800,
      });
      expect(viewRegion(rect, canvasSize, 100, {})).toEqual({
         x: 100,
         y: 100,
         w: 1000,
         h: 800,
      });
   });

   it('a quarter is half the rectangle plus one space, clipped to the canvas', () => {
      expect(viewRegion(rect, canvasSize, 100, { area: 'nw' })).toEqual({
         x: 100,
         y: 100,
         w: 600,
         h: 500,
      });
      expect(viewRegion(rect, canvasSize, 100, { area: 'ne' })).toEqual({
         x: 500,
         y: 100,
         w: 600,
         h: 500,
      });
      expect(viewRegion(rect, canvasSize, 100, { area: 'sw' })).toEqual({
         x: 100,
         y: 400,
         w: 600,
         h: 500,
      });
      expect(viewRegion(rect, canvasSize, 100, { area: 'se' })).toEqual({
         x: 500,
         y: 400,
         w: 600,
         h: 500,
      });
   });

   it('clips a region to the canvas and refuses an empty clip with REGION_INVALID', () => {
      expect(viewRegion(rect, canvasSize, 100, {
         region: [
            -100,
            900,
            300,
            500,
         ],
      })).toEqual({
         x: 0,
         y: 900,
         w: 200,
         h: 100,
      });
      expect(codeOf(() => viewRegion(rect, canvasSize, 100, {
         region: [
            1300,
            0,
            100,
            100,
         ],
      }))).toBe('REGION_INVALID');
   });

   it('refuses area and region together with ARGS_CONFLICT', () => {
      expect(codeOf(() => viewRegion(rect, canvasSize, 100, {
         area: 'ne',
         region: [
            0,
            0,
            10,
            10,
         ],
      }))).toBe('ARGS_CONFLICT');
   });
});

describe('planView', () => {
   it('keeps the longest image side, margins included, at most 1,280 px', () => {
      expect(VIEW_MAX_SIDE).toBe(1280);
      expect(MARGIN_TOP).toBe(20);
      expect(MARGIN_LEFT).toBe(44);
      expect(planView({
         x: 0,
         y: 0,
         w: 4000,
         h: 2000,
      })).toMatchObject({
         width: 1236,
         imageWidth: 1280,
      });
      expect(planView({
         x: 0,
         y: 0,
         w: 1000,
         h: 5000,
      })).toMatchObject({
         height: 1260,
         imageHeight: 1280,
      });
      // A small region is never enlarged.
      expect(planView({
         x: 0,
         y: 0,
         w: 300,
         h: 200,
      })).toEqual({
         scale: 1,
         width: 300,
         height: 200,
         imageWidth: 344,
         imageHeight: 220,
      });
      expect(planView({
         x: 0,
         y: 0,
         w: 300,
         h: 200,
      }, 0.5)).toMatchObject({
         scale: 0.5,
         width: 150,
         height: 100,
      });
   });
});
