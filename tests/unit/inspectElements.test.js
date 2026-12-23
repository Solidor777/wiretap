import { describe, it, expect, beforeEach } from 'vitest';
import {
   CHILD_ROWS_MAX,
   LIST_MAX,
   buildRow,
   childRows,
   fitReport,
   resolveTarget,
   shortPath,
} from '../../src/bridge/inspect/elements.js';

/** @type {{ x: number, y: number, width: number, height: number }} The box of an element no test sets one for. */
const DEFAULT_RECT = {
   x: 10,
   y: 20,
   width: 100,
   height: 30,
};

/**
 * Build a fake InspectView: happy-dom lays nothing out, so styles and boxes come from lookup tables.
 * @param {object} [options] - What differs from the defaults.
 * @param {Map<Element, Record<string, string>>} [options.styles] - Computed style overrides per element.
 * @param {Map<Element, { x: number, y: number, width: number, height: number }>} [options.rects] - Boxes per element.
 * @param {number} [options.scrollX] - The page scroll across.
 * @param {number} [options.scrollY] - The page scroll down.
 * @returns {object} A fake InspectView.
 */
function makeView({ styles = new Map(), rects = new Map(), scrollX = 0, scrollY = 0 } = {}) {
   return {
      getComputedStyle: (element) => ({
         display: 'block',
         visibility: 'visible',
         opacity: '1',
         overflowX: 'visible',
         overflowY: 'visible',
         position: 'static',
         transform: 'none',
         translate: 'none',
         rotate: 'none',
         scale: 'none',
         perspective: 'none',
         filter: 'none',
         backdropFilter: 'none',
         contain: 'none',
         willChange: 'auto',
         fontSize: '16px',
         fontFamily: '"Open Sans", sans-serif',
         color: 'rgb(0, 0, 0)',
         backgroundColor: 'rgba(0, 0, 0, 0)',
         ...styles.get(element),
      }),
      rectOf: (element) => rects.get(element) ?? DEFAULT_RECT,
      viewport: () => ({
         width: 1000,
         height: 800,
         scrollX,
         scrollY,
      }),
      elementFromPoint: () => null,
   };
}

/**
 * Set the scroll and client sizes of an element, which happy-dom reports as 0.
 * @param {Element} element - The element whose sizes are set.
 * @param {Record<string, number>} sizes - Values for scrollWidth, clientWidth, scrollHeight and clientHeight.
 * @returns {void}
 */
function setSizes(element, sizes) {
   for (const [name, value] of Object.entries(sizes)) {
      Object.defineProperty(element, name, {
         value,
         configurable: true,
      });
   }
}

/**
 * Parse markup into the document body and return the body.
 * @param {string} html - The markup.
 * @returns {HTMLElement} The body.
 */
function mount(html) {
   document.body.innerHTML = html;
   return document.body;
}

beforeEach(() => {
   document.body.innerHTML = '';
});

describe('shortPath', () => {
   it('builds a short path of the element and its two nearest ancestors', () => {
      mount('<div id="app-5"><section class="window-content tab"><div class="a b"></div></section></div>');
      expect(shortPath(document.querySelector('.a'))).toBe('div#app-5 > section.window-content > div.a');
   });

   it('stops at the root and names a bare tag', () => {
      const lone = document.createElement('p');
      expect(shortPath(lone)).toBe('p');
   });
});

describe('resolveTarget by selector', () => {
   /** @type {object} The deps for a selector target. */
   let deps;
   /** @type {Element[]} The 12 list items. */
   let items;

   beforeEach(() => {
      mount(
         '<ul>' + Array.from({ length: 12 }, (_, i) => '<li title="Item ' + (i + 1) + '">x</li>').join('') + '</ul>',
      );
      items = [...document.querySelectorAll('li')];
      deps = {
         document,
         view: makeView(),
      };
   });

   it('refuses both, neither, and a selector the browser rejects', () => {
      expect(() =>
         resolveTarget(
            {
               selector: 'a',
               window: 'b',
            },
            deps,
         ),
      ).toThrow(
         expect.objectContaining({ code: 'ARGS_INVALID' }),
      );
      expect(() => resolveTarget({}, deps)).toThrow(expect.objectContaining({ code: 'ARGS_INVALID' }));
      // A browser throws a DOMException named SyntaxError for a selector it cannot parse.
      const browser = {
         ...deps,
         document: {
            querySelectorAll: () => {
               throw new DOMException('MOCK_REFUSAL', 'SyntaxError');
            },
         },
      };
      expect(() => resolveTarget({ selector: 'div[' }, browser)).toThrow(
         expect.objectContaining({
            code: 'ARGS_INVALID',
            message: 'selector is not a valid CSS selector.',
         }),
      );
   });

   it('lists up to 10 matches and inspects nothing', () => {
      const target = resolveTarget({ selector: 'li' }, deps);
      expect(LIST_MAX).toBe(10);
      expect(target.matches).toBe(12);
      expect(target.list).toHaveLength(10);
      expect(target.list[0]).toEqual({
         match: 1,
         tag: 'li',
         path: expect.any(String),
         label: 'Item 1',
         box: [
            10,
            20,
            100,
            30,
         ],
      });
   });

   it('adds the page scroll to a list box', () => {
      deps.view = makeView({
         scrollX: 5,
         scrollY: 7,
      });
      expect(resolveTarget({ selector: 'li' }, deps).list[0].box).toEqual([
         15,
         27,
         100,
         30,
      ]);
   });

   it('picks one match and refuses a match past the count', () => {
      expect(
         resolveTarget(
            {
               selector: 'li',
               match: 3,
            },
            deps,
         ).element,
      ).toBe(items[2]);
      expect(() =>
         resolveTarget(
            {
               selector: 'li',
               match: 13,
            },
            deps,
         ),
      ).toThrow(
         expect.objectContaining({
            code: 'ELEMENT_NOT_FOUND',
            message: 'Only 12 elements match.',
         }),
      );
   });

   it('returns the element itself when exactly one matches', () => {
      expect(resolveTarget({ selector: 'ul' }, deps).element).toBe(document.querySelector('ul'));
   });

   it('refuses no match with ELEMENT_NOT_FOUND', () => {
      expect(() => resolveTarget({ selector: '#none' }, deps)).toThrow(
         expect.objectContaining({
            code: 'ELEMENT_NOT_FOUND',
            message: 'No element matches the selector.',
         }),
      );
   });

   it('reads the label text of at most LIST_MAX matches', () => {
      mount('<ul>' + '<li>text</li>'.repeat(25) + '</ul>');
      /** @type {number} How many times a label read the text of a match. */
      let reads = 0;
      for (const item of document.querySelectorAll('li')) {
         Object.defineProperty(item, 'textContent', {
            get: () => {
               reads += 1;
               return 'text';
            },
         });
      }
      const target = resolveTarget({ selector: 'li' }, deps);
      expect(target.matches).toBe(25);
      expect(reads).toBe(LIST_MAX);
   });

   it('labels a list row by title attribute, then aria-label, then the first 40 characters of its text', () => {
      mount(
         '<p title="T">text</p><p aria-label="Aria">text</p><p>' + 'word '.repeat(20) + '</p>',
      );
      const rows = resolveTarget({ selector: 'p' }, deps).list;
      expect(rows[0].label).toBe('T');
      expect(rows[1].label).toBe('Aria');
      expect(rows[2].label).toBe(('word '.repeat(20)).trim().slice(0, 40));
      expect(rows[2].label).toHaveLength(40);
   });
});

describe('resolveTarget by window', () => {
   /** @type {object} The deps for a window target. */
   let deps;
   /** @type {Element} The element of the legacy window. */
   let legacyElement;
   /** @type {Element} The element of the Goblin Boss window. */
   let bossElement;

   beforeEach(() => {
      mount('<div id="g"></div><div id="b"></div><div id="l"></div>');
      legacyElement = document.querySelector('#l');
      bossElement = document.querySelector('#b');
      deps = {
         document,
         view: makeView(),
         foundry: {
            applications: {
               instances: new Map([
                  [
                     'a',
                     {
                        title: 'Goblin',
                        element: document.querySelector('#g'),
                     },
                  ],
                  [
                     'b',
                     {
                        title: 'Goblin Boss',
                        element: bossElement,
                     },
                  ],
               ]),
            },
         },
         ui: {
            windows: {
               7: {
                  title: 'GOBLIN',
                  element: [legacyElement],
               },
            },
         },
      };
   });

   it('refuses no title match with ELEMENT_NOT_FOUND', () => {
      expect(() => resolveTarget({ window: 'Nothing' }, deps)).toThrow(
         expect.objectContaining({
            code: 'ELEMENT_NOT_FOUND',
            message: 'No open window has that title.',
         }),
      );
   });

   it('uses the exact title matches when there are any, and picks one with match', () => {
      const listed = resolveTarget({ window: 'goblin' }, deps);
      expect(listed.matches).toBe(2);
      expect(listed.list.map((row) => row.label)).toEqual([
         'Goblin',
         'GOBLIN',
      ]);
      expect(
         resolveTarget(
            {
               window: 'goblin',
               match: 2,
            },
            deps,
         ).element,
      ).toBe(legacyElement);
      expect(() =>
         resolveTarget(
            {
               window: 'goblin',
               match: 3,
            },
            deps,
         ),
      ).toThrow(
         expect.objectContaining({ code: 'ELEMENT_NOT_FOUND' }),
      );
   });

   it('falls back to titles that contain the text', () => {
      expect(resolveTarget({ window: 'boss' }, deps).element).toBe(bossElement);
   });

   it('skips windows that are not rendered', () => {
      deps.foundry.applications.instances.set('c', {
         title: 'Ghost',
         element: null,
      });
      deps.foundry.applications.instances.set('d', {
         title: 'Ghost',
         element: document.createElement('div'),
      });
      expect(() => resolveTarget({ window: 'Ghost' }, deps)).toThrow(
         expect.objectContaining({ code: 'ELEMENT_NOT_FOUND' }),
      );
   });

   it('counts a window listed twice once', () => {
      deps.ui.windows[8] = {
         title: 'Goblin',
         element: document.querySelector('#g'),
      };
      expect(
         resolveTarget(
            {
               window: 'Goblin',
               match: 1,
            },
            deps,
         ).label,
      ).toBe('Goblin');
      expect(resolveTarget({ window: 'Goblin' }, deps).element).toBeUndefined();
      expect(resolveTarget({ window: 'Goblin' }, deps).matches).toBe(2);
   });
});

describe('buildRow', () => {
   it('describes the element', () => {
      mount('<div id="x" class="c1 c2 c3 c4 c5 c6 c7 c8"></div>');
      const element = document.querySelector('#x');
      const view = makeView({
         styles: new Map([
            [
               element,
               {
                  position: 'absolute',
                  fontFamily: "'" + 'F'.repeat(50) + "', serif",
                  backgroundColor: 'red',
               },
            ],
         ]),
      });
      expect(buildRow(element, view, false)).toEqual({
         tag: 'div',
         id: 'x',
         classes: 'c1 c2 c3 c4 c5 c6 +2',
         box: [
            10,
            20,
            100,
            30,
         ],
         display: 'block',
         position: 'absolute',
         font: '16px ' + 'F'.repeat(40),
         color: 'rgb(0, 0, 0)',
         background: 'red',
      });
   });

   it('removes quotes from the font family', () => {
      mount('<div></div>');
      const element = document.querySelector('div');
      expect(buildRow(element, makeView(), false).font).toBe('16px Open Sans');
   });

   it('names each hidden reason, first that applies', () => {
      mount(
         '<div id="outer"><span id="noneChild"></span></div><i id="invisible"></i><i id="empty"></i>' +
            '<i id="faded"></i>' +
            '<div class="scroller"><b id="clipped"></b></div>',
      );
      const get = (id) => document.querySelector('#' + id);
      const view = makeView({
         styles: new Map([
            [
               get('outer'),
               { display: 'none' },
            ],
            [
               get('invisible'),
               { visibility: 'hidden' },
            ],
            [
               get('faded'),
               { opacity: '0' },
            ],
            [
               document.querySelector('.scroller'),
               { overflowY: 'auto' },
            ],
         ]),
         rects: new Map([
            [
               get('empty'),
               {
                  x: 0,
                  y: 0,
                  width: 0,
                  height: 10,
               },
            ],
            [
               document.querySelector('.scroller'),
               {
                  x: 0,
                  y: 0,
                  width: 100,
                  height: 100,
               },
            ],
            [
               get('clipped'),
               {
                  x: 0,
                  y: 200,
                  width: 50,
                  height: 20,
               },
            ],
         ]),
      });
      expect(buildRow(get('noneChild'), view, false)).toMatchObject({
         hidden: 'display:none',
         by: 'div#outer',
      });
      expect(buildRow(get('outer'), view, false)).toMatchObject({ hidden: 'display:none' });
      expect(buildRow(get('outer'), view, false)).not.toHaveProperty('by');
      expect(buildRow(get('invisible'), view, false).hidden).toBe('visibility');
      expect(buildRow(get('empty'), view, false).hidden).toBe('zero size');
      expect(buildRow(get('faded'), view, false).hidden).toBe('opacity 0');
      expect(buildRow(get('clipped'), view, false)).toMatchObject({
         hidden: 'outside parent',
         by: 'div.scroller',
      });
      expect(buildRow(document.querySelector('.scroller'), view, false)).not.toHaveProperty('hidden');
   });

   it('does not report display: contents as zero size or outside its parent', () => {
      mount('<div class="scroller"><span id="c"></span></div>');
      const child = document.querySelector('#c');
      const scroller = document.querySelector('.scroller');
      const view = makeView({
         styles: new Map([
            [
               child,
               { display: 'contents' },
            ],
            [
               scroller,
               { overflowY: 'hidden' },
            ],
         ]),
         rects: new Map([
            [
               child,
               {
                  x: 0,
                  y: 500,
                  width: 0,
                  height: 0,
               },
            ],
            [
               scroller,
               {
                  x: 0,
                  y: 0,
                  width: 100,
                  height: 100,
               },
            ],
         ]),
      });
      expect(buildRow(child, view, false)).not.toHaveProperty('hidden');
   });

   describe('outside parent follows the containing block', () => {
      /** The box of the clipping ancestor. */
      const clipBox = {
         x: 0,
         y: 0,
         width: 100,
         height: 100,
      };
      /** A box well outside the clipping ancestor. */
      const farBox = {
         x: 0,
         y: 500,
         width: 20,
         height: 20,
      };

      /**
       * Build an outer clipper, a middle box and a child, and read the child's row.
       * @param {object} middle - Style of the middle element.
       * @param {object} outer - Style of the outer element.
       * @param {object} child - Style of the child.
       * @returns {object} The child's row.
       */
      const rowOf = (middle, outer, child) => {
         mount('<div id="o"><div id="m"><b id="c"></b></div></div>');
         const get = (id) => document.querySelector('#' + id);
         return buildRow(
            get('c'),
            makeView({
               styles: new Map([
                  [
                     get('o'),
                     outer,
                  ],
                  [
                     get('m'),
                     middle,
                  ],
                  [
                     get('c'),
                     child,
                  ],
               ]),
               rects: new Map([
                  [
                     get('o'),
                     clipBox,
                  ],
                  [
                     get('m'),
                     clipBox,
                  ],
                  [
                     get('c'),
                     farBox,
                  ],
               ]),
            }),
            false,
         );
      };

      it('hides an in-flow child outside a clipping parent', () => {
         expect(rowOf({}, { overflowX: 'hidden' }, {})).toMatchObject({
            hidden: 'outside parent',
            by: 'div#o',
         });
      });

      it('clips an absolute child by an overflow ancestor above its positioned ancestor', () => {
         expect(rowOf({ position: 'relative' }, { overflowX: 'hidden' }, { position: 'absolute' })).toMatchObject({
            hidden: 'outside parent',
            by: 'div#o',
         });
      });

      it('clips an absolute child by an overflow ancestor that is its positioned ancestor', () => {
         expect(
            rowOf(
               {},
               {
                  overflowX: 'hidden',
                  position: 'relative',
               },
               { position: 'absolute' },
            ),
         ).toMatchObject({
            hidden: 'outside parent',
            by: 'div#o',
         });
      });

      it('does not clip an absolute child by an overflow parent that is not positioned', () => {
         expect(rowOf({ overflowX: 'hidden' }, {}, { position: 'absolute' })).not.toHaveProperty('hidden');
      });

      it('does not clip a fixed child by an overflow ancestor', () => {
         expect(rowOf({}, { overflowX: 'hidden' }, { position: 'fixed' })).not.toHaveProperty('hidden');
      });

      it('skips a display: contents ancestor that sets overflow as a clipper', () => {
         expect(rowOf({ display: 'contents', overflowX: 'hidden' }, {}, {})).not.toHaveProperty('hidden');
      });

      it('skips a display: contents ancestor as a containing block of a fixed child', () => {
         expect(
            rowOf(
               {
                  display: 'contents',
                  transform: 'matrix(1, 0, 0, 1, 0, 0)',
               },
               { overflowX: 'hidden' },
               { position: 'fixed' },
            ),
         ).not.toHaveProperty('hidden');
      });

      it.each([
         ['translate', { translate: '10px 0px' }],
         ['rotate', { rotate: '5deg' }],
         ['scale', { scale: '2' }],
         ['backdrop-filter', { backdropFilter: 'blur(4px)' }],
         ['contain: paint', { contain: 'paint' }],
         ['contain: layout', { contain: 'layout' }],
         ['container-type: inline-size', { containerType: 'inline-size' }],
         ['container-type: size', { containerType: 'size' }],
         ['will-change: translate', { willChange: 'translate' }],
         ['will-change: backdrop-filter', { willChange: 'opacity, backdrop-filter' }],
         ['will-change: contain', { willChange: 'contain' }],
      ])('clips a fixed child by an overflow ancestor above a block made by %s', (_name, block) => {
         expect(rowOf(block, { overflowX: 'hidden' }, { position: 'fixed' })).toMatchObject({
            hidden: 'outside parent',
            by: 'div#o',
         });
      });

      it.each([
         ['contain: style', { contain: 'style' }],
         ['container-type: normal', { containerType: 'normal' }],
         ['will-change: opacity', { willChange: 'opacity' }],
      ])('does not clip a fixed child past a box with %s', (_name, block) => {
         expect(rowOf(block, { overflowX: 'hidden' }, { position: 'fixed' })).not.toHaveProperty('hidden');
      });

      it('clips a fixed child by an overflow ancestor that has a transform', () => {
         expect(
            rowOf(
               {},
               {
                  overflowX: 'hidden',
                  transform: 'matrix(1, 0, 0, 1, 0, 0)',
               },
               { position: 'fixed' },
            ),
         ).toMatchObject({
            hidden: 'outside parent',
            by: 'div#o',
         });
      });
   });

   it('names an ancestor with opacity 0', () => {
      mount('<div id="p"><span id="c"></span></div>');
      const view = makeView({
         styles: new Map([
            [
               document.querySelector('#p'),
               { opacity: '0' },
            ],
         ]),
      });
      expect(buildRow(document.querySelector('#c'), view, false)).toMatchObject({
         hidden: 'opacity 0',
         by: 'div#p',
      });
   });

   it('marks cut when content overflows a clipping box', () => {
      mount('<div id="s"></div><div id="v"></div>');
      const scroller = document.querySelector('#s');
      setSizes(scroller, {
         scrollWidth: 200,
         clientWidth: 200,
         scrollHeight: 900,
         clientHeight: 300,
      });
      const plain = document.querySelector('#v');
      setSizes(plain, {
         scrollWidth: 200,
         clientWidth: 200,
         scrollHeight: 900,
         clientHeight: 300,
      });
      const view = makeView({
         styles: new Map([
            [
               scroller,
               { overflowY: 'auto' },
            ],
         ]),
      });
      expect(buildRow(scroller, view, false).cut).toEqual({
         scroll: [
            200,
            900,
         ],
         client: [
            200,
            300,
         ],
      });
      expect(buildRow(plain, view, false)).not.toHaveProperty('cut');
   });

   it('leaves static position and a transparent background out of child rows only', () => {
      mount('<div id="a"></div><div id="b"></div>');
      const first = document.querySelector('#a');
      const second = document.querySelector('#b');
      const view = makeView({
         styles: new Map([
            [
               second,
               {
                  position: 'fixed',
                  backgroundColor: 'blue',
               },
            ],
         ]),
      });
      expect(buildRow(first, view, false)).toMatchObject({
         position: 'static',
         background: 'rgba(0, 0, 0, 0)',
      });
      const child = buildRow(first, view, true);
      expect(child).not.toHaveProperty('position');
      expect(child).not.toHaveProperty('background');
      expect(buildRow(second, view, true)).toMatchObject({
         position: 'fixed',
         background: 'blue',
      });
   });
});

describe('childRows', () => {
   /** @type {Element} The root with 10 children of 4 children each. */
   let root;

   beforeEach(() => {
      mount(
         '<div id="root">' +
            '<div><i></i><i></i><i></i><i></i></div>'.repeat(10) +
            '</div>',
      );
      root = document.querySelector('#root');
   });

   it('walks children in document order to the depth and caps them at 40 with a count', () => {
      const { rows, cut } = childRows(root, 2, makeView());
      const expected = Array.from({ length: 10 }).flatMap(() => [
         1,
         2,
         2,
         2,
         2,
      ]);
      expect(CHILD_ROWS_MAX).toBe(40);
      expect(rows).toHaveLength(40);
      expect(cut).toBe(10);
      expect(rows.map((row) => row.depth)).toEqual(expected.slice(0, 40));
   });

   it('stops at the depth', () => {
      const { rows, cut } = childRows(root, 1, makeView());
      expect(rows).toHaveLength(10);
      expect(cut).toBe(0);
      expect(rows.every((row) => row.depth === 1)).toBe(true);
   });

   it('gives no rows at depth 0', () => {
      expect(childRows(root, 0, makeView())).toEqual({
         rows: [],
         cut: 0,
      });
   });
});

describe('fitReport', () => {
   /**
    * Build a row of about 100 bytes.
    * @param {number} index - A number that makes the row different.
    * @returns {object} A row of about 100 bytes.
    */
   const rowOf = (index) => ({
      tag: 'div',
      note: 'n' + index + 'x'.repeat(80),
   });

   it('cuts rows from the end to fit the budget and adds the count', () => {
      const rows40 = Array.from({ length: 40 }, (_, i) => rowOf(i));
      const text = fitReport({ element: { tag: 'section' } }, rows40, 10, 2000);
      expect(new TextEncoder().encode(JSON.stringify(text)).length).toBeLessThanOrEqual(2000);
      expect(text.children.length).toBeGreaterThan(0);
      expect(text.children.length).toBeLessThan(40);
      expect(text.children).toEqual(rows40.slice(0, text.children.length));
      expect(text.rowsCut).toBe(10 + (40 - text.children.length));
      // One more row would exceed the budget, so the kept count is the largest that fits.
      const one = fitReport({ element: { tag: 'section' } }, rows40.slice(0, text.children.length + 1), 0, Infinity);
      expect(new TextEncoder().encode(JSON.stringify(one)).length).toBeGreaterThan(2000);
   });

   it('keeps every row and leaves rowsCut out when nothing was cut', () => {
      const rows2 = [
         rowOf(1),
         rowOf(2),
      ];
      expect(fitReport({ element: { tag: 'p' } }, rows2, 0, 4000)).toEqual({
         element: { tag: 'p' },
         children: rows2,
      });
   });

   it('reports the rows already cut even when all the rest fit', () => {
      const rows2 = [
         rowOf(1),
         rowOf(2),
      ];
      expect(fitReport({ element: 1 }, rows2, 3, 4000).rowsCut).toBe(3);
   });
});
