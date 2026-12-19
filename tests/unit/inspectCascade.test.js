import {
   describe,
   it,
   expect,
   beforeEach,
} from 'vitest';
import {
   INSPECT_PROPERTIES,
   collectStyleRules,
   compareDeclarations,
   findRules,
} from '../../src/bridge/inspect/cascade.js';

/**
 * Build a declaration with defaults, for the comparator tests.
 * @param {object} over - The fields that differ from the defaults.
 * @returns {object} A Declaration.
 */
const decl = (over) => ({
   important: false,
   inline: false,
   layer: [],
   specificity: [
      0,
      0,
      0,
   ],
   order: 0,
   ...over,
});

/**
 * Build a fake CSSStyleDeclaration over a property table.
 * @param {Record<string, string>} values - Property values by name.
 * @param {string[]} [important] - Names declared with !important.
 * @returns {object} A fake with getPropertyValue and getPropertyPriority.
 */
function makeStyle(values, important = []) {
   return {
      getPropertyValue: (name) => values[name] ?? '',
      getPropertyPriority: (name) => (important.includes(name) ? 'important' : ''),
   };
}

/** A fake style rule; the walk reads its constructor name. */
class CSSStyleRule {
   constructor(selectorText, values = {}, important = []) {
      this.selectorText = selectorText;
      this.style = makeStyle(values, important);
   }
}

/** A fake @media rule. */
class CSSMediaRule {
   constructor(mediaText, cssRules) {
      this.media = { mediaText };
      this.cssRules = cssRules;
   }
}

/** A fake @supports rule. */
class CSSSupportsRule {
   constructor(conditionText, cssRules) {
      this.conditionText = conditionText;
      this.cssRules = cssRules;
   }
}

/** A fake @layer block rule. */
class CSSLayerBlockRule {
   constructor(name, cssRules) {
      this.name = name;
      this.cssRules = cssRules;
   }
}

/** A fake @layer statement rule. */
class CSSLayerStatementRule {
   constructor(nameList) {
      this.nameList = nameList;
   }
}

/** A fake @container rule. */
class CSSContainerRule {
   constructor(cssRules) {
      this.cssRules = cssRules;
   }
}

/** A fake @import rule. */
class CSSImportRule {
   constructor(styleSheet, layerName = null, mediaText = '') {
      this.styleSheet = styleSheet;
      this.layerName = layerName;
      this.media = { mediaText };
   }
}

/**
 * Build a fake sheet.
 * @param {string | null} href - The sheet URL, or null for a style element.
 * @param {object[]} cssRules - The fake rules the sheet holds.
 * @returns {object} A fake CSSStyleSheet.
 */
const sheetOf = (href, cssRules) => ({
   href,
   cssRules,
});

/** @type {object} The deps of the walk: screen media match, everything but "unsupported" is supported. */
const deps = {
   matchMedia: (query) => ({ matches: query === 'screen' }),
   supports: (condition) => condition !== 'unsupported',
};

/**
 * Build a fake InspectView whose computed style returns fixed values.
 * @param {Record<string, string>} computed - The computed values by property.
 * @returns {object} A fake view.
 */
const viewOf = (computed) => ({
   getComputedStyle: () => ({ getPropertyValue: (name) => computed[name] ?? '' }),
});

/**
 * Make a detached element with an optional inline style table.
 * @param {string} tag - The tag name.
 * @param {object} [options] - Attributes.
 * @param {string} [options.id] - The id attribute.
 * @param {string} [options.className] - The class attribute.
 * @param {object} [options.inline] - A fake style for the style attribute.
 * @returns {HTMLElement} The element.
 */
function make(tag, {
   id,
   className,
   inline,
} = {}) {
   const element = document.createElement(tag);
   if (id) {
      element.id = id;
   }
   if (className) {
      element.className = className;
   }
   Object.defineProperty(element, 'style', {
      value: inline ?? makeStyle({}),
      configurable: true,
   });
   return element;
}

describe('compareDeclarations', () => {
   it('ranks important over normal, then inline, then layers, then specificity, then order', () => {
      expect(
         compareDeclarations(decl({
            important: true,
            specificity: [
               0,
               0,
               1,
            ],
         }), decl({ specificity: [
            1,
            0,
            0,
         ] })),
      ).toBeGreaterThan(0);
      expect(compareDeclarations(decl({ inline: true }), decl({
         specificity: [
            9,
            9,
            9,
         ],
         order: 99,
      }))).toBeGreaterThan(
         0,
      );
      expect(
         compareDeclarations(decl({ specificity: [
            0,
            1,
            0,
         ] }), decl({ specificity: [
            0,
            0,
            9,
         ] })),
      ).toBeGreaterThan(0);
      expect(compareDeclarations(decl({ order: 2 }), decl({ order: 1 }))).toBeGreaterThan(0);
   });

   it('puts unlayered after layered for normal and reverses layers for important', () => {
      expect(compareDeclarations(decl({ layer: [] }), decl({
         layer: [3],
         specificity: [
            5,
            0,
            0,
         ],
      }))).toBeGreaterThan(0);
      expect(compareDeclarations(decl({ layer: [1] }), decl({
         layer: [0],
         specificity: [
            5,
            0,
            0,
         ],
      }))).toBeGreaterThan(
         0,
      );
      expect(
         compareDeclarations(decl({
            important: true,
            layer: [0],
         }), decl({
            important: true,
            layer: [],
         })),
      ).toBeGreaterThan(0);
      expect(
         compareDeclarations(decl({
            important: true,
            layer: [0],
         }), decl({
            important: true,
            layer: [1],
         })),
      ).toBeGreaterThan(0);
   });

   it("ranks a layer's own rules after its sublayers for normal declarations", () => {
      expect(compareDeclarations(decl({ layer: [2] }), decl({ layer: [
         2,
         0,
      ] }))).toBeGreaterThan(0);
   });
});

describe('collectStyleRules', () => {
   it('orders layers by first declaration, including statements, nesting and anonymous blocks', () => {
      const sheet = sheetOf('http://localhost:30000/css/a.css', [
         new CSSLayerStatementRule([
            'reset',
            'base',
         ]),
         new CSSLayerBlockRule('base', [new CSSLayerBlockRule('inner', [new CSSStyleRule('.x', { color: 'red' })])]),
         new CSSLayerBlockRule('reset', [new CSSStyleRule('.y')]),
         new CSSLayerBlockRule('', [new CSSStyleRule('.z')]),
         new CSSStyleRule('.w'),
      ]);
      const { rules } = collectStyleRules([sheet], deps);
      expect(rules.map((rule) => [
         rule.layerName ?? '',
         rule.layer,
      ])).toEqual([
         [
            'base.inner',
            [
               1,
               0,
            ],
         ],
         [
            'reset',
            [0],
         ],
         [
            '(anonymous)',
            [2],
         ],
         [
            '',
            [],
         ],
      ]);
   });

   it('shares one layer order across sheets and names a dotted layer in one block', () => {
      const first = sheetOf('http://localhost:30000/css/a.css', [new CSSLayerStatementRule(['a'])]);
      const second = sheetOf('http://localhost:30000/css/b.css', [
         new CSSLayerBlockRule('b.c', [new CSSStyleRule('.p')]),
         new CSSLayerBlockRule('a', [new CSSStyleRule('.q')]),
      ]);
      const { rules } = collectStyleRules([
         first,
         second,
      ], deps);
      expect(rules.map((rule) => [
         rule.layerName,
         rule.layer,
      ])).toEqual([
         [
            'b.c',
            [
               1,
               0,
            ],
         ],
         [
            'a',
            [0],
         ],
      ]);
   });

   it('names the sheet by its path, or <style> without an href, and orders rules by visit', () => {
      const { rules } = collectStyleRules(
         [
            sheetOf('http://localhost:30000/modules/x/style.css', [new CSSStyleRule('.a')]),
            sheetOf(null, [new CSSStyleRule('.b')]),
         ],
         deps,
      );
      expect(rules.map((rule) => [
         rule.sheet,
         rule.selectors,
      ])).toEqual([
         [
            'modules/x/style.css',
            ['.a'],
         ],
         [
            '<style>',
            ['.b'],
         ],
      ]);
      expect(rules[1].order).toBeGreaterThan(rules[0].order);
   });

   it('enters matching @media, supported @supports, @container and @import sheets only', () => {
      const imported = sheetOf('http://localhost:30000/css/i.css', [new CSSStyleRule('.imported')]);
      const layered = sheetOf('http://localhost:30000/css/l.css', [new CSSStyleRule('.layered')]);
      const skipped = sheetOf('http://localhost:30000/css/s.css', [new CSSStyleRule('.skipped')]);
      const sheet = sheetOf('http://localhost:30000/css/a.css', [
         new CSSMediaRule('screen', [new CSSStyleRule('.screen')]),
         new CSSMediaRule('print', [new CSSStyleRule('.print')]),
         new CSSSupportsRule('display: grid', [new CSSStyleRule('.supported')]),
         new CSSSupportsRule('unsupported', [new CSSStyleRule('.unsupported')]),
         new CSSContainerRule([new CSSStyleRule('.container')]),
         new CSSImportRule(imported),
         new CSSImportRule(layered, 'lib'),
         new CSSImportRule(skipped, null, 'print'),
      ]);
      const { rules } = collectStyleRules([sheet], deps);
      expect(rules.map((rule) => rule.selectors[0])).toEqual([
         '.screen',
         '.supported',
         '.container',
         '.imported',
         '.layered',
      ]);
      expect(rules[4].layerName).toBe('lib');
      expect(rules[4].sheet).toBe('css/l.css');
   });

   it('stops at the visit cap and says so', () => {
      const big = sheetOf(null, Array.from({ length: 20 }, (_, index) => new CSSStyleRule('.r' + index)));
      const collection = collectStyleRules([big], {
         ...deps,
         maxVisits: 5,
      });
      expect(collection).toMatchObject({ stopped: true });
      expect(collection.rules).toHaveLength(5);
      expect(collectStyleRules([big], deps).stopped).toBe(false);
   });
});

describe('findRules', () => {
   /** @type {HTMLElement} The inspected element. */
   let element;

   beforeEach(() => {
      element = make('div', { className: 'window-content t u' });
   });

   it('counts an unreadable sheet and reports unknown instead of none', () => {
      const readable = sheetOf(null, [new CSSStyleRule('.window-content', { display: 'flex' })]);
      const crossOrigin = {
         href: 'http://example.com/x.css',
         get cssRules() {
            throw new DOMException('blocked', 'SecurityError');
         },
      };
      const collection = collectStyleRules([
         readable,
         crossOrigin,
      ], deps);
      expect(collection.sheetsUnread).toBe(1);
      expect(findRules(element, collection, viewOf({ width: '120px' })).width).toEqual({
         value: '120px',
         rule: 'unknown',
      });
   });

   it('reports none for a property no rule sets when every sheet was read', () => {
      const only = sheetOf(null, [new CSSStyleRule('.window-content', { display: 'flex' })]);
      const collection = collectStyleRules([only], deps);
      expect(findRules(element, collection, viewOf({ height: '5px' })).height).toEqual({
         value: '5px',
         rule: 'none',
      });
   });

   it('skips a disabled sheet so its rule is never named as a winner', () => {
      const disabled = sheetOf(null, [new CSSStyleRule('.window-content', { display: 'grid' })]);
      disabled.disabled = true;
      const enabled = sheetOf(null, [new CSSStyleRule('.t', { display: 'flex' })]);
      const collection = collectStyleRules([enabled, disabled], deps);
      expect(collection.rules.map((rule) => rule.selectors)).toEqual([['.t']]);
      expect(findRules(element, collection, viewOf({ display: 'flex' })).display).toMatchObject({ rule: '.t' });
   });

   it('says search stopped for a property not found when the walk stopped', () => {
      const big = sheetOf(null, Array.from({ length: 20 }, (_, index) => new CSSStyleRule('.r' + index)));
      const collection = collectStyleRules([big], {
         ...deps,
         maxVisits: 3,
      });
      expect(findRules(element, collection, viewOf({})).width).toEqual({
         value: '',
         rule: 'search stopped',
      });
   });

   it('finds the winning rule with its sheet and declared text, and the layer of a layered winner', () => {
      const core = sheetOf('http://localhost:30000/css/foundry2.css', [
         new CSSLayerBlockRule('applications', [
            new CSSStyleRule('.app .window-content', { display: 'flex' }),
            new CSSStyleRule('.window-content', { position: 'relative' }),
         ]),
      ]);
      const module = sheetOf('http://localhost:30000/modules/x/style.css', [
         new CSSStyleRule('.window-content', { display: 'grid' }),
      ]);
      const collection = collectStyleRules([
         core,
         module,
      ], deps);
      const found = findRules(element, collection, viewOf({
         display: 'grid',
         position: 'relative',
      }));
      expect(found.display).toEqual({
         value: 'grid',
         declared: 'grid',
         rule: '.window-content',
         sheet: 'modules/x/style.css',
      });
      expect(found.position).toEqual({
         value: 'relative',
         declared: 'relative',
         rule: '.window-content',
         sheet: 'css/foundry2.css',
         layer: 'applications',
      });
   });

   it('lists the keys in INSPECT_PROPERTIES order', () => {
      const collection = collectStyleRules([], deps);
      expect(Object.keys(findRules(element, collection, viewOf({})))).toEqual(INSPECT_PROPERTIES);
   });

   it('counts a shorthand for its longhands', () => {
      const collection = collectStyleRules(
         [
            sheetOf(null, [
               new CSSStyleRule('.t', { font: '12px Signika' }),
               new CSSStyleRule('.u', { background: 'red' }),
            ]),
         ],
         deps,
      );
      const found = findRules(element, collection, viewOf({}));
      expect(found['font-family']).toMatchObject({
         rule: '.t',
         declared: '12px Signika',
      });
      expect(found['font-size']).toMatchObject({ rule: '.t' });
      expect(found['background-color']).toMatchObject({ rule: '.u' });
   });

   it('matches overflow by overflow, overflow-x or overflow-y', () => {
      const collection = collectStyleRules(
         [sheetOf(null, [new CSSStyleRule('.t', { 'overflow-y': 'auto' })])],
         deps,
      );
      expect(findRules(element, collection, viewOf({})).overflow).toMatchObject({
         rule: '.t',
         declared: 'auto',
      });
   });

   it('ranks an inline style above normal author rules and below important ones', () => {
      const inlineElement = make('div', {
         className: 'forced',
         inline: makeStyle({
            color: 'blue',
            display: 'inline',
         }),
      });
      const collection = collectStyleRules(
         [
            sheetOf(null, [
               new CSSStyleRule('.forced', { display: 'block' }, ['display']),
               new CSSStyleRule('.forced', { color: 'green' }),
            ]),
         ],
         deps,
      );
      const found = findRules(inlineElement, collection, viewOf({}));
      expect(found.color).toMatchObject({
         rule: 'inline',
         declared: 'blue',
      });
      expect(found.color.sheet).toBeUndefined();
      expect(found.display).toMatchObject({
         rule: '.forced',
         declared: 'block',
      });
   });

   it('takes the most specific matching selector of a selector list', () => {
      const collection = collectStyleRules(
         [
            sheetOf(null, [
               new CSSStyleRule('#nomatch, .t, div.t.u', { width: '10px' }),
               new CSSStyleRule('.window-content.t', { width: '20px' }),
            ]),
         ],
         deps,
      );
      // div.t.u (0,2,1) beats .window-content.t (0,2,0) although the later rule is later in order.
      expect(findRules(element, collection, viewOf({})).width).toMatchObject({
         rule: 'div.t.u',
         declared: '10px',
      });
   });

   it('skips a selector the engine refuses to match', () => {
      const collection = collectStyleRules(
         [sheetOf(null, [
            new CSSStyleRule('!!bad', { width: '1px' }),
            new CSSStyleRule('.t', { width: '2px' }),
         ])],
         deps,
      );
      expect(findRules(element, collection, viewOf({})).width).toMatchObject({ rule: '.t' });
   });

   it('cuts a long selector to 120 characters', () => {
      const long = '.t' + '.u'.repeat(100);
      const longRule = new CSSStyleRule(long + ', .window-content', { width: '1px' });
      const collection = collectStyleRules([sheetOf(null, [longRule])], deps);
      const winner = findRules(make('div', { className: 't u' }), collection, viewOf({})).width;
      expect(winner.rule).toHaveLength(120);
      expect(winner.rule.endsWith('…')).toBe(true);
   });

   it('reports an inherited property from the nearest ancestor with a rule', () => {
      const outer = make('div', { id: 'outer' });
      const middle = make('section');
      const inner = make('p');
      outer.append(middle);
      middle.append(inner);
      const collection = collectStyleRules(
         [sheetOf('http://localhost:30000/css/test.css', [new CSSStyleRule('#outer', { color: 'red' })])],
         deps,
      );
      const found = findRules(inner, collection, viewOf({ color: 'rgb(255, 0, 0)' }));
      expect(found.color).toEqual({
         value: 'rgb(255, 0, 0)',
         declared: 'red',
         rule: '#outer',
         sheet: 'css/test.css',
         inherited: 'div#outer',
      });
      expect(found.width.inherited).toBeUndefined();
   });
});
