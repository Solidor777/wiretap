import { describe, it, expect } from 'vitest';
import {
   FILTER_PATTERN_MAX_CHARS,
   FILTER_PATTERN_TIME_MAX_MS,
   compareSortEntries,
   matchesValue,
   parseFilterOp,
} from '~/bridge/scripts/searchFilters.js';

/** @type {string[]} One filter for each operator, on the same path and value where the operator allows it. */
const EVERY_OPERATOR = [
   'cost=100',
   'cost!=100',
   'cost<100',
   'cost<=100',
   'cost>100',
   'cost>=100',
   'cost~/100/',
   'cost!~/100/',
];

/**
 * Expect a filter to be refused with `ARGS_INVALID`.
 * @param {string} filter - The filter text.
 * @returns {void}
 */
function expectRefused(filter) {
   expect(() => parseFilterOp(filter), filter).toThrow(expect.objectContaining({ code: 'ARGS_INVALID' }));
}

describe('searchFilters limits', () => {
   it('caps a pattern at 100 characters and its tests at 5,000 ms', () => {
      expect(FILTER_PATTERN_MAX_CHARS).toBe(100);
      expect(FILTER_PATTERN_TIME_MAX_MS).toBe(5000);
   });
});

describe('parseFilterOp', () => {
   it('reads every operator', () => {
      expect(parseFilterOp('flags.world.price>=100')).toEqual({
         path: 'flags.world.price',
         op: '>=',
         value: '100',
         number: 100,
      });
      expect(parseFilterOp('flags.world.price<=5')).toMatchObject({
         path: 'flags.world.price',
         op: '<=',
         value: '5',
         number: 5,
      });
      expect(parseFilterOp('system.level<3')).toMatchObject({
         path: 'system.level',
         op: '<',
         value: '3',
         number: 3,
      });
      expect(parseFilterOp('system.level>-2.5')).toMatchObject({
         path: 'system.level',
         op: '>',
         value: '-2.5',
         number: -2.5,
      });
      expect(parseFilterOp('system.rarity=common')).toMatchObject({
         path: 'system.rarity',
         op: '=',
         value: 'common',
      });
      expect(parseFilterOp('system.rarity!=common')).toMatchObject({
         path: 'system.rarity',
         op: '!=',
         value: 'common',
      });
      expect(parseFilterOp('name~/^gob/')).toMatchObject({
         path: 'name',
         op: '~',
         value: '/^gob/',
         pattern: {
            body: '^gob',
            flags: '',
         },
      });
      expect(parseFilterOp('name!~/^gob/i')).toMatchObject({
         path: 'name',
         op: '!~',
         value: '/^gob/i',
         pattern: {
            body: '^gob',
            flags: 'i',
         },
      });
   });

   it('splits at the first operator character', () => {
      expect(parseFilterOp('name=a<b')).toMatchObject({
         path: 'name',
         op: '=',
         value: 'a<b',
      });
      expect(parseFilterOp('name=x!=y')).toMatchObject({
         path: 'name',
         op: '=',
         value: 'x!=y',
      });   });

   it('reads !~ and != before ~ and =', () => {
      expect(parseFilterOp('flags.world.x!=3').op).toBe('!=');
      expect(parseFilterOp('name!~/gob/').op).toBe('!~');
      expect(parseFilterOp('flags.world.x=3').op).toBe('=');
      expect(parseFilterOp('name~/gob/').op).toBe('~');
   });

   it('reads a pattern with no flags or the i flag', () => {
      expect(parseFilterOp('name~/^gob/i').pattern).toEqual({
         body: '^gob',
         flags: 'i',
      });
      expect(parseFilterOp('name~/^gob/').pattern).toEqual({
         body: '^gob',
         flags: '',
      });
      // A slash inside the body is kept: the body runs from the first slash to the last.
      expect(parseFilterOp('img~/tokens\\/gob/').pattern.body).toBe('tokens\\/gob');
   });

   it('refuses a pattern that is not /body/ or /body/i, longer than 100 characters, or invalid', () => {
      for (const filter of [
         'name~gob',
         'name~/gob',
         'name~gob/',
         'name~/gob/g',
         'name~/gob/m',
         'name~/gob/ii',
         'name!~/gob/s',
         `name~/${'a'.repeat(FILTER_PATTERN_MAX_CHARS + 1)}/`,
         'name~/(/',
         'name!~/[/i',
      ]) {
         expectRefused(filter);
      }
      expect(parseFilterOp(`name~/${'a'.repeat(FILTER_PATTERN_MAX_CHARS)}/`).pattern.body).toHaveLength(
         FILTER_PATTERN_MAX_CHARS,
      );
   });

   it('refuses a number comparison whose value is not a number', () => {
      expect(() => parseFilterOp('cost<abc')).toThrow(expect.objectContaining({ code: 'ARGS_INVALID' }));
      for (const filter of [
         'cost<=abc',
         'cost>1x',
         'cost>=Infinity',
         'cost<NaN',
      ]) {
         expectRefused(filter);
      }
   });

   it('refuses a filter with no operator character, naming the filter', () => {
      expect(() => parseFilterOp('MOCK_noOperator')).toThrow(expect.objectContaining({
         code: 'ARGS_INVALID',
         message: expect.stringContaining('MOCK_noOperator'),
      }));
   });
});

describe('matchesValue', () => {
   it('compares = and != as text, numbers included', () => {
      expect(matchesValue(100, parseFilterOp('cost=100'))).toBe(true);
      expect(matchesValue('100', parseFilterOp('cost=100'))).toBe(true);
      expect(matchesValue(true, parseFilterOp('flag=true'))).toBe(true);
      expect(matchesValue(101, parseFilterOp('cost=100'))).toBe(false);
      expect(matchesValue('a', parseFilterOp('name!=b'))).toBe(true);
      expect(matchesValue('b', parseFilterOp('name!=b'))).toBe(false);
      expect(matchesValue(100, parseFilterOp('cost!=100'))).toBe(false);
   });

   it('compares < <= > >= as numbers; a non-number value never matches', () => {
      expect(matchesValue(150, parseFilterOp('cost>100'))).toBe(true);
      expect(matchesValue(100, parseFilterOp('cost>100'))).toBe(false);
      expect(matchesValue(100, parseFilterOp('cost>=100'))).toBe(true);
      expect(matchesValue(99, parseFilterOp('cost>=100'))).toBe(false);
      expect(matchesValue(99, parseFilterOp('cost<100'))).toBe(true);
      expect(matchesValue(100, parseFilterOp('cost<100'))).toBe(false);
      expect(matchesValue(100, parseFilterOp('cost<=100'))).toBe(true);
      expect(matchesValue(101, parseFilterOp('cost<=100'))).toBe(false);
      expect(matchesValue('150', parseFilterOp('cost>100'))).toBe(false);
      expect(matchesValue('50', parseFilterOp('cost<100'))).toBe(false);
      expect(matchesValue(true, parseFilterOp('cost>0'))).toBe(false);
   });

   it('never matches a missing value, for every operator including !=', () => {
      for (const filter of EVERY_OPERATOR.filter((text) => !text.includes('~'))) {
         /** @type {ReturnType<typeof parseFilterOp>} The parsed filter. */
         const parsed = parseFilterOp(filter);
         for (const actual of [
            undefined,
            null,
            { value: 100 },
            [100],
         ]) {
            expect(matchesValue(actual, parsed), `${filter} on ${JSON.stringify(actual)}`).toBe(false);
         }
      }
   });
});

describe('compareSortEntries', () => {
   /** @type {Array<{ value: string | number | undefined, uuid: string }>} Numbers, text, a tie and missing values. */
   const entries = [
      {
         value: 10,
         uuid: 'Actor.MOCK1',
      },
      {
         value: 9,
         uuid: 'Actor.MOCK2',
      },
      {
         value: 'b',
         uuid: 'Actor.MOCK3',
      },
      {
         value: 'a',
         uuid: 'Actor.MOCK4',
      },
      {
         value: undefined,
         uuid: 'Actor.MOCK5',
      },
      {
         value: 9,
         uuid: 'Actor.MOCK0',
      },
      {
         value: undefined,
         uuid: 'Actor.MOCK6',
      },
   ];

   /**
    * Sort a copy of the entries in one direction and list their uuids.
    * @param {'asc' | 'desc'} direction - The sort direction.
    * @returns {string[]} The uuids in sorted order.
    */
   function sortedUuids(direction) {
      return [...entries].sort((a, b) => compareSortEntries(a, b, direction)).map((entry) => entry.uuid);
   }

   it('sorts numbers before text, numbers as numbers, ties by uuid', () => {
      expect(sortedUuids('asc')).toEqual([
         'Actor.MOCK0',
         'Actor.MOCK2',
         'Actor.MOCK1',
         'Actor.MOCK4',
         'Actor.MOCK3',
         'Actor.MOCK5',
         'Actor.MOCK6',
      ]);
   });

   it('reverses present values for desc and keeps missing values last', () => {
      expect(sortedUuids('desc')).toEqual([
         'Actor.MOCK3',
         'Actor.MOCK4',
         'Actor.MOCK1',
         'Actor.MOCK0',
         'Actor.MOCK2',
         'Actor.MOCK5',
         'Actor.MOCK6',
      ]);
   });

   it('compares text with localeCompare, not by code unit', () => {
      /** @type {Array<{ value: string, uuid: string }>} Text whose code-unit order differs from its locale order. */
      const text = [
         {
            value: 'B',
            uuid: 'Actor.MOCK1',
         },
         {
            value: 'a',
            uuid: 'Actor.MOCK2',
         },
      ];
      expect(text.sort((a, b) => compareSortEntries(a, b, 'asc')).map((entry) => entry.value)).toEqual([
         'a',
         'B',
      ]);
   });
});
