import { describe, it, expect, vi } from 'vitest';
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

describe('scriptCore', () => {
   it('is a frozen table, so a script cannot replace an operation', () => {
      expect(Object.isFrozen(scriptCore)).toBe(true);
   });

   it('holds exactly the read, write, view and fog operations', () => {
      expect(Object.keys(scriptCore).sort()).toEqual([
         'batchDocuments',
         'createDocuments',
         'deleteDocuments',
         'describeSchema',
         'documentTypes',
         'readDocument',
         'replaceDocument',
         'resetFog',
         'searchDocuments',
         'updateDocuments',
         'viewNumbers',
         'viewScene',
      ]);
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
});
