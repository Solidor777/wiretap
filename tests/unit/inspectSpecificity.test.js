import {
   describe,
   it,
   expect,
} from 'vitest';
import {
   specificity,
   splitSelectorList,
} from '../../src/bridge/inspect/specificity.js';

describe('specificity', () => {
   it.each([
      [
         '*',
         [
            0,
            0,
            0,
         ],
      ],
      [
         'li',
         [
            0,
            0,
            1,
         ],
      ],
      [
         'ul li',
         [
            0,
            0,
            2,
         ],
      ],
      [
         'ul ol+li',
         [
            0,
            0,
            3,
         ],
      ],
      [
         'h1 + *[rel=up]',
         [
            0,
            1,
            1,
         ],
      ],
      [
         'ul ol li.red',
         [
            0,
            1,
            3,
         ],
      ],
      [
         'li.red.level',
         [
            0,
            2,
            1,
         ],
      ],
      [
         '#x34y',
         [
            1,
            0,
            0,
         ],
      ],
      [
         '#s12:not(FOO)',
         [
            1,
            0,
            1,
         ],
      ],
      [
         '.foo :is(.bar, #baz)',
         [
            1,
            1,
            0,
         ],
      ],
      [
         ':where(#a, .b) p',
         [
            0,
            0,
            1,
         ],
      ],
      [
         ':nth-child(2n+1 of .item)',
         [
            0,
            2,
            0,
         ],
      ],
      [
         ':nth-child(2n+1)',
         [
            0,
            1,
            0,
         ],
      ],
      [
         'a::before',
         [
            0,
            0,
            2,
         ],
      ],
      [
         'a:before',
         [
            0,
            0,
            2,
         ],
      ],
      [
         'a:hover',
         [
            0,
            1,
            1,
         ],
      ],
      [
         'input[type="a,b"]',
         [
            0,
            1,
            1,
         ],
      ],
      [
         'input[title="x]y"]',
         [
            0,
            1,
            1,
         ],
      ],
      [
         '.a\\:b',
         [
            0,
            1,
            0,
         ],
      ],
      [
         'a:has(> img.x)',
         [
            0,
            1,
            2,
         ],
      ],
   ])('specificity of %s', (selector, expected) => {
      expect(specificity(selector)).toEqual(expected);
   });
});

describe('splitSelectorList', () => {
   it('splits a selector list at top-level commas only', () => {
      expect(splitSelectorList('a, :is(b, c), d[x="1,2"]')).toEqual([
         'a',
         ':is(b, c)',
         'd[x="1,2"]',
      ]);
   });

   it('keeps one selector whole', () => {
      expect(splitSelectorList('.a > .b')).toEqual(['.a > .b']);
   });
});
