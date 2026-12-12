import { describe, it, expect, vi } from 'vitest';
import { APPROVAL_STALE } from '$shared/writePermissions.js';
import { bindCore, ERROR_MESSAGE_MAX_BYTES, scriptCore } from '~/bridge/scripts/core.js';
import { batchDocuments } from '~/bridge/scripts/writeBatch.js';
import { replaceDocument } from '~/bridge/scripts/writeReplace.js';
import { createDocuments, deleteDocuments, updateDocuments } from '~/bridge/scripts/writes.js';

// The five writes are replaced by spies, so a test sees the params the bound core passes them.
vi.mock('~/bridge/scripts/writes.js', async (importOriginal) => {
   /** @type {typeof import('~/bridge/scripts/writes.js')} The real module. */
   const actual = await importOriginal();
   return {
      ...actual,
      createDocuments: vi.fn(async () => 'created'),
      updateDocuments: vi.fn(async () => 'updated'),
      deleteDocuments: vi.fn(async () => 'deleted'),
   };
});

vi.mock('~/bridge/scripts/writeBatch.js', () => ({ batchDocuments: vi.fn(async () => 'batched') }));

vi.mock('~/bridge/scripts/writeReplace.js', () => ({ replaceDocument: vi.fn(async () => 'replaced') }));

/** @type {{ resetFog: import('vitest').Mock }} The spy that stands in for the fog reset, made before the mocks run. */
const fog = vi.hoisted(() => ({ resetFog: vi.fn(async () => 'reset') }));

// The fog reset is replaced by a spy, so a test sees the params the bound core passes it.
vi.mock('~/bridge/scripts/fog.js', () => ({ resetFog: fog.resetFog }));

/**
 * The spies that stand in for the scene building and bulk edit operations, made before the mocks run.
 * @type {{ placeTokens: import('vitest').Mock, editTokens: import('vitest').Mock, placeTiles: import('vitest').Mock,
 * updateMatching: import('vitest').Mock }}
 */
const build = vi.hoisted(() => ({
   placeTokens: vi.fn(async () => 'placed'),
   editTokens: vi.fn(async () => 'edited'),
   placeTiles: vi.fn(async () => 'tiled'),
   updateMatching: vi.fn(async () => 'matched'),
}));

// The scene building and bulk edit operations are replaced by spies, so a test sees the params the bound core passes;
// the modules' other exports stay real, so core.js may import them.
vi.mock('~/bridge/scripts/tokens.js', async (importOriginal) => ({
   ...await importOriginal(),
   placeTokens: build.placeTokens,
}));

vi.mock('~/bridge/scripts/tokenEdits.js', async (importOriginal) => ({
   ...await importOriginal(),
   editTokens: build.editTokens,
}));

vi.mock('~/bridge/scripts/tiles.js', async (importOriginal) => ({
   ...await importOriginal(),
   placeTiles: build.placeTiles,
}));

vi.mock('~/bridge/scripts/matching.js', async (importOriginal) => ({
   ...await importOriginal(),
   updateMatching: build.updateMatching,
}));

describe('scriptCore', () => {
   it('is a frozen table, so a script cannot replace an operation', () => {
      expect(Object.isFrozen(scriptCore)).toBe(true);
   });

   it('holds exactly the read, write, view, fog, scene building, bulk edit and change approval operations', () => {
      expect(Object.keys(scriptCore).sort()).toEqual([
         'approveChange',
         'batchDocuments',
         'createDocuments',
         'deleteDocuments',
         'describeSchema',
         'documentTypes',
         'editTokens',
         'placeTiles',
         'placeTokens',
         'readDocument',
         'recordWritten',
         'replaceDocument',
         'resetFog',
         'searchDocuments',
         'stopIfCancelled',
         'updateDocuments',
         'updateMatching',
         'viewNumbers',
         'viewScene',
      ]);
   });

   it('offers placeTokens, editTokens, placeTiles and updateMatching', async () => {
      expect(scriptCore.placeTokens).toBeTypeOf('function');
      expect(scriptCore.editTokens).toBeTypeOf('function');
      expect(scriptCore.placeTiles).toBeTypeOf('function');
      expect(scriptCore.updateMatching).toBeTypeOf('function');
      await expect(scriptCore.placeTokens({ scene: 'MOCKSCENE0000001' })).resolves.toBe('placed');
      await expect(scriptCore.placeTiles({ scene: 'MOCKSCENE0000001' })).resolves.toBe('tiled');
      expect(build.placeTokens).toHaveBeenCalledWith({ scene: 'MOCKSCENE0000001' });
      expect(build.placeTiles).toHaveBeenCalledWith({ scene: 'MOCKSCENE0000001' });
   });

   it('offers viewScene, viewNumbers and resetFog', () => {
      expect(scriptCore.viewScene).toBeTypeOf('function');
      expect(scriptCore.viewNumbers).toBeTypeOf('function');
      expect(scriptCore.resetFog).toBeTypeOf('function');
   });

   it('bounds the error text a core operation builds to the ack budget', () => {
      expect(ERROR_MESSAGE_MAX_BYTES).toBe(256);
   });
});

describe('bindCore', () => {
   /**
    * The approval a call owns.
    * @type {{ uncovered: () => never[], ask: () => Promise<void>, stopIfCancelled: () => void }}
    */
   const approval = {
      uncovered: () => [],
      ask: async () => undefined,
      stopIfCancelled: () => undefined,
   };

   it('returns a frozen table with the same members as scriptCore', () => {
      const bound = bindCore(approval);
      expect(Object.isFrozen(bound)).toBe(true);
      expect(Object.keys(bound).sort()).toEqual(Object.keys(scriptCore).sort());
   });

   it('keeps every member that does not write as the original', () => {
      const bound = bindCore(approval);
      for (const name of [
         'describeSchema',
         'documentTypes',
         'readDocument',
         'searchDocuments',
         'viewNumbers',
         'viewScene',
      ]) {
         expect(bound[name], name).toBeTypeOf('function');
         expect(bound[name]).toBe(scriptCore[name]);
      }
   });

   it('gives the five writes the call approval, which wins over one in the params', async () => {
      const bound = bindCore(approval);
      /** @type {{ uncovered: () => never[], ask: () => Promise<void> }} An approval a script tries to pass in. */
      const foreign = {
         uncovered: () => [],
         ask: async () => undefined,
      };
      await expect(bound.updateDocuments({
         updates: [],
         approval: foreign,
      })).resolves.toBe('updated');
      await expect(bound.createDocuments({ documentName: 'Actor' })).resolves.toBe('created');
      await expect(bound.deleteDocuments({ uuids: [] })).resolves.toBe('deleted');
      await expect(bound.replaceDocument({ uuid: 'Actor.x' })).resolves.toBe('replaced');
      await expect(bound.batchDocuments({ updates: [] })).resolves.toBe('batched');
      expect(updateDocuments).toHaveBeenCalledWith({
         updates: [],
         approval,
      });
      expect(createDocuments).toHaveBeenCalledWith({
         documentName: 'Actor',
         approval,
      });
      expect(deleteDocuments).toHaveBeenCalledWith({
         uuids: [],
         approval,
      });
      expect(replaceDocument).toHaveBeenCalledWith({
         uuid: 'Actor.x',
         approval,
      });
      expect(batchDocuments).toHaveBeenCalledWith({
         updates: [],
         approval,
      });
   });

   it('bindCore passes the call approval into resetFog', async () => {
      const bound = bindCore(approval);
      /** @type {{ uncovered: () => never[], ask: () => Promise<void> }} An approval a script tries to pass in. */
      const foreign = {
         uncovered: () => [],
         ask: async () => undefined,
      };
      await expect(bound.resetFog({
         sceneId: 'MOCKSCENE0000001',
         approval: foreign,
      })).resolves.toBe('reset');
      expect(fog.resetFog).toHaveBeenCalledWith({
         sceneId: 'MOCKSCENE0000001',
         approval,
      });
   });

   it('bindCore passes the call approval into editTokens and updateMatching', async () => {
      const bound = bindCore(approval);
      /** @type {{ uncovered: () => never[], ask: () => Promise<void> }} An approval a script tries to pass in. */
      const foreign = {
         uncovered: () => [],
         ask: async () => undefined,
      };
      await expect(bound.editTokens({
         scene: 'MOCKSCENE0000001',
         hidden: true,
         approval: foreign,
      })).resolves.toBe('edited');
      await expect(bound.updateMatching({
         documentName: 'Actor',
         approval: foreign,
      })).resolves.toBe('matched');
      expect(build.editTokens).toHaveBeenCalledWith({
         scene: 'MOCKSCENE0000001',
         hidden: true,
         approval,
      });
      expect(build.updateMatching).toHaveBeenCalledWith({
         documentName: 'Actor',
         approval,
      });
   });

   it('bindCore passes the call approval into placeTokens and placeTiles, so a cancelled call stops them', async () => {
      const bound = bindCore(approval);
      await bound.placeTokens({
         scene: 'MOCKSCENE0000001',
         groups: [],
      });
      await bound.placeTiles({
         scene: 'MOCKSCENE0000001',
         tiles: [],
      });
      expect(build.placeTokens).toHaveBeenCalledWith({
         scene: 'MOCKSCENE0000001',
         groups: [],
         approval,
      });
      expect(build.placeTiles).toHaveBeenCalledWith({
         scene: 'MOCKSCENE0000001',
         tiles: [],
         approval,
      });
   });

   it('bindCore binds recordWritten to the call approval, and the unbound one does nothing', () => {
      /** @type {{ recordWritten: import('vitest').Mock }} A call approval that records the uuids it is given. */
      const fake = { recordWritten: vi.fn() };
      bindCore(fake).recordWritten(['Actor.MOCKACTOR0000001']);
      expect(fake.recordWritten).toHaveBeenCalledWith(['Actor.MOCKACTOR0000001']);
      expect(scriptCore.recordWritten(['Actor.MOCKACTOR0000001'])).toBeUndefined();
   });

   it('bindCore binds approveChange and stopIfCancelled to the call approval and owner', async () => {
      /** @type {unknown} The `game` global before the test, put back afterwards. */
      const savedGame = globalThis.game;
      // The World changes permission is Ask, so the change shows its needs to the call approval.
      globalThis.game = {
         settings: {
            get: vi.fn((module, key) => (key === 'worldChanges' ? 'ask' : undefined)),
         },
      };
      try {
         /**
          * A call approval that records the needs it is shown and leaves them uncovered, so the change ends stale.
          * @type {{ uncovered: import('vitest').Mock, ask: import('vitest').Mock,
          * stopIfCancelled: import('vitest').Mock }}
          */
         const fake = {
            uncovered: vi.fn((needs) => needs),
            ask: vi.fn(async () => 'window'),
            stopIfCancelled: vi.fn(),
         };
         /** @type {{ label: string, type: string }[]} The one item the change names. */
         const items = [{
            label: 'blue glow',
            type: 'Light preset',
         }];
         await expect(bindCore(fake, 'MOCK-module').approveChange({
            area: 'world',
            action: 'change',
            items,
         })).rejects.toMatchObject({ code: APPROVAL_STALE });
         expect(fake.uncovered.mock.calls[0][0][0].uuid).toBe('MOCK-module:blue glow');
         bindCore(fake, 'MOCK-module').stopIfCancelled();
         expect(fake.stopIfCancelled).toHaveBeenCalledTimes(1);
         fake.uncovered.mockClear();
         await expect(bindCore(fake).approveChange({
            area: 'world',
            action: 'change',
            items,
         })).rejects.toMatchObject({ code: APPROVAL_STALE });
         expect(fake.uncovered.mock.calls[0][0][0].uuid).toBe('wiretap:blue glow');
      } finally {
         globalThis.game = savedGame;
      }
   });
});
