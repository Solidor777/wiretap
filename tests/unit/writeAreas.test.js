import { describe, it, expect } from 'vitest';
import { areaOf, containerOf } from '~/bridge/approvals/writeAreas.js';

describe('areaOf and containerOf', () => {
   it('puts a document inside a pack in compendiums, a scene stored in a pack included', () => {
      expect(areaOf({ documentName: 'Scene', pack: 'world.maps' })).toBe('compendiums');
      expect(areaOf({ documentName: 'Wall', pack: 'world.maps', parent: { documentName: 'Scene' } }))
         .toBe('compendiums');
   });

   it('names the pack title as the container of a compendium document', () => {
      globalThis.game = { packs: new Map([['world.maps', { title: 'Maps' }]]) };
      expect(containerOf({ documentName: 'Scene', pack: 'world.maps' })).toBe('Maps');
      expect(containerOf({ documentName: 'Scene', pack: 'world.other' })).toBe('world.other');
   });

   it('puts a world scene and anything under it in maps, a token delta item included', () => {
      const scene = { documentName: 'Scene', name: 'Farm' };
      const token = { documentName: 'Token', parent: scene };
      const item = { documentName: 'Item', parent: { documentName: 'ActorDelta', parent: token } };
      expect(areaOf(scene)).toBe('maps');
      expect(areaOf(item)).toBe('maps');
      expect(containerOf(item)).toBe('Farm');
   });

   it('puts every other document in world', () => {
      expect(areaOf({ documentName: 'Actor' })).toBe('world');
      expect(areaOf({ documentName: 'Item', parent: { documentName: 'Actor' } })).toBe('world');
      expect(containerOf({ documentName: 'Actor' })).toBeNull();
   });
});
