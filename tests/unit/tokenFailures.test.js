import { describe, it, expect } from 'vitest';
import { createSubjectFailures } from '~/bridge/scripts/tokenFailures.js';

describe('createSubjectFailures', () => {
   it('keys each failure by token by default, the key first', () => {
      const failures = createSubjectFailures();
      failures.notApplied('TOKEN00000000001', 'MOCK text');
      expect(Object.keys(failures.fields().failures[0])).toEqual([
         'token',
         'code',
         'message',
      ]);
   });

   it('keys each failure by actor when asked, the key first', () => {
      const failures = createSubjectFailures('actor');
      failures.record('Actor.ACTOR00000000001', new Error('MOCK error'));
      expect(Object.keys(failures.fields().failures[0])).toEqual([
         'actor',
         'code',
         'message',
      ]);
      expect(failures.fields().failures[0]).toEqual({
         actor: 'Actor.ACTOR00000000001',
         code: 'OP_FAILED',
         message: 'MOCK error',
      });
   });
});
