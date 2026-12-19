import { shortPath } from '~/bridge/inspect/elements.js';
import { specificity, splitSelectorList } from '~/bridge/inspect/specificity.js';

/**
 * A style rule gathered from the sheets, with where it sits in the cascade.
 * @typedef {object} CollectedRule
 * @property {string[]} selectors - The rule's selectors, one per list entry.
 * @property {CSSStyleDeclaration} style - The rule's declarations.
 * @property {number[]} layer - The layer ranks from the top; empty for an unlayered rule.
 * @property {string} [layerName] - The dotted layer name; absent for an unlayered rule.
 * @property {number} order - The index of the rule in the walk, which is its order of appearance.
 * @property {string} sheet - The sheet path without the leading slash, or "<style>" for a sheet without an href.
 */

/** @typedef {{ rules: CollectedRule[], stopped: boolean, sheetsUnread: number }} RuleCollection */

/**
 * One declaration of a property, with what the cascade ranks it by.
 * @typedef {object} Declaration
 * @property {boolean} important - True for an !important declaration.
 * @property {boolean} inline - True for the element's style attribute.
 * @property {number[]} layer - The layer ranks from the top; empty when unlayered.
 * @property {import('~/bridge/inspect/specificity.js').Specificity} specificity - The selector's specificity.
 * @property {number} order - The order of appearance.
 */

/**
 * The rule found for one property.
 * @typedef {object} RuleEntry
 * @property {string} value - The computed value.
 * @property {string} [declared] - The winning declaration's text.
 * @property {string} rule - The winning selector (cut to 120 characters), "inline", "none", "unknown" or
 * "search stopped".
 * @property {string} [sheet] - The sheet path of a winning stylesheet rule.
 * @property {string} [layer] - The dotted layer name of a layered winner.
 * @property {string} [inherited] - The short path of the ancestor that supplies an inherited property.
 */

/** @type {string[]} The properties an inspection reports a rule for. */
export const INSPECT_PROPERTIES = [
   'display',
   'visibility',
   'width',
   'height',
   'overflow',
   'font-family',
   'font-size',
   'color',
   'background-color',
   'position',
];

/** @type {number} The most rules one walk visits before it stops. */
export const RULE_VISIT_MAX = 50000;

/** @type {number} The most characters of a selector in a result. */
const SELECTOR_MAX = 120;

/** @type {string[]} The properties that inherit, so an ancestor's rule can supply them. */
const INHERITED_PROPERTIES = [
   'visibility',
   'font-family',
   'font-size',
   'color',
];

/** @type {Record<string, string[]>} The names whose declarations count for a property, the property itself first. */
const DECLARING_NAMES = {
   'font-family': [
      'font-family',
      'font',
   ],
   'font-size': [
      'font-size',
      'font',
   ],
   'background-color': [
      'background-color',
      'background',
   ],
   overflow: [
      'overflow',
      'overflow-x',
      'overflow-y',
   ],
};

/**
 * A node of the layer tree: its children by name, each with the rank it was first declared at.
 * @typedef {{ next: number, rank: number, children: Map<string | symbol, LayerNode> }} LayerNode
 */

/**
 * Where the walk is in the layer tree.
 * @typedef {{ node: LayerNode, ranks: number[], names: string[] }} LayerContext
 */

/**
 * The state shared by one walk.
 * @typedef {object} WalkState
 * @property {CollectedRule[]} rules - The style rules gathered so far.
 * @property {number} visits - The rules visited so far.
 * @property {boolean} stopped - True once the visit cap was passed.
 * @property {number} unread - The sheets whose rules could not be read.
 * @property {number} max - The visit cap.
 * @property {{ matchMedia: Function, supports: Function }} deps - The media and support tests.
 */

/**
 * Read a sheet's path.
 * @param {string | null | undefined} href - The sheet URL.
 * @returns {string} The path without the leading slash, or "<style>" when there is no href.
 */
function sheetName(href) {
   if (!href) {
      return '<style>';
   }
   try {
      return new URL(href).pathname.replace(/^\//, '');
   } catch {
      return href;
   }
}

/**
 * Enter a layer from a context, creating the layer tree nodes the name needs.
 * Algorithm: layer order is the order of first declaration among siblings; a dotted name is nested layers; an
 * anonymous layer is a new sibling every time.
 * Source: CSS Cascading and Inheritance Level 5, section 6.4 (https://www.w3.org/TR/css-cascade-5/).
 * @param {LayerContext} context - The layer the name is written in.
 * @param {string} dotted - The dotted layer name, or an empty string for an anonymous layer.
 * @returns {LayerContext} The context of the named layer.
 */
function enterLayer(context, dotted) {
   /** @type {(string | symbol)[]} The keys to descend, one per name segment. */
   const keys = dotted === '' ? [Symbol('anonymous')] : dotted.split('.');
   /** @type {LayerNode} The node being descended from. */
   let node = context.node;
   /** @type {number[]} The ranks so far. */
   const ranks = [...context.ranks];
   /** @type {string[]} The name segments so far. */
   const names = [...context.names];
   for (const key of keys) {
      /** @type {LayerNode | undefined} The child under that key. */
      let child = node.children.get(key);
      if (!child) {
         child = {
            next: 0,
            rank: node.next,
            children: new Map(),
         };
         node.next += 1;
         node.children.set(key, child);
      }
      ranks.push(child.rank);
      names.push(typeof key === 'symbol' ? '(anonymous)' : key);
      node = child;
   }
   return {
      node,
      ranks,
      names,
   };
}

/**
 * Tell whether a media rule's or import's media list applies.
 * @param {{ media?: { mediaText?: string } }} rule - The rule or sheet.
 * @param {WalkState} state - The walk state.
 * @returns {boolean} True when there is no media list or it matches.
 */
function mediaApplies(rule, state) {
   /** @type {string} The media query text. */
   const text = rule.media?.mediaText ?? '';
   return text === '' || state.deps.matchMedia(text).matches;
}

/**
 * Walk a rule list depth first, collecting style rules. A rule is classified by its constructor name, which native
 * CSSOM classes keep through minification.
 * @param {CSSRuleList | CSSRule[]} rules - The rules to walk.
 * @param {LayerContext} context - The layer the rules are in.
 * @param {string} sheet - The name of the sheet they belong to.
 * @param {WalkState} state - The state shared by the whole walk.
 * @returns {void}
 */
function walkRules(rules, context, sheet, state) {
   for (const rule of rules) {
      if (state.stopped) {
         return;
      }
      state.visits += 1;
      if (state.visits > state.max) {
         state.stopped = true;
         return;
      }
      switch (rule.constructor.name) {
         case 'CSSStyleRule': {
            state.rules.push({
               selectors: splitSelectorList(rule.selectorText),
               style: rule.style,
               layer: context.ranks,
               ...(context.names.length > 0 ? { layerName: context.names.join('.') } : {}),
               order: state.visits,
               sheet,
            });
            break;
         }
         case 'CSSMediaRule': {
            if (mediaApplies(rule, state)) {
               walkRules(rule.cssRules, context, sheet, state);
            }
            break;
         }
         case 'CSSSupportsRule': {
            if (state.deps.supports(rule.conditionText)) {
               walkRules(rule.cssRules, context, sheet, state);
            }
            break;
         }
         case 'CSSContainerRule': {
            // A container query depends on layout, which the walk does not evaluate; its rules are kept and the
            // element match decides.
            walkRules(rule.cssRules, context, sheet, state);
            break;
         }
         case 'CSSLayerBlockRule': {
            walkRules(rule.cssRules, enterLayer(context, rule.name), sheet, state);
            break;
         }
         case 'CSSLayerStatementRule': {
            for (const name of rule.nameList) {
               enterLayer(context, name);
            }
            break;
         }
         case 'CSSImportRule': {
            if (rule.styleSheet && mediaApplies(rule, state)) {
               walkSheet(
                  rule.styleSheet,
                  typeof rule.layerName === 'string' ? enterLayer(context, rule.layerName) : context,
                  state,
               );
            }
            break;
         }
         default:
            break;
      }
   }
}

/**
 * Walk one sheet, counting it as unread when its rules cannot be read.
 * A disabled sheet applies no rules, so it is skipped.
 * @param {CSSStyleSheet} sheet - The sheet to read.
 * @param {LayerContext} context - The layer the sheet's rules start in.
 * @param {WalkState} state - The state shared by the whole walk.
 * @returns {void}
 */
function walkSheet(sheet, context, state) {
   if (sheet.disabled === true) {
      return;
   }
   /** @type {CSSRuleList | CSSRule[]} The sheet's rules. */
   let rules;
   try {
      rules = sheet.cssRules;
   } catch {
      state.unread += 1;
      return;
   }
   if (mediaApplies(sheet, state)) {
      walkRules(rules, context, sheetName(sheet.href), state);
   }
}

/**
 * Collect the style rules that can apply, in cascade order of appearance, from the sheets.
 * Algorithm: depth-first walk of the rule trees, entering @media that match, @supports that hold, @container, @layer
 * blocks and @import sheets.
 * Source: CSS Cascading and Inheritance Level 5, sections 6.2 and 6.4 (https://www.w3.org/TR/css-cascade-5/).
 * @param {Iterable<CSSStyleSheet>} sheets - The sheets in document order.
 * @param {{ matchMedia: (query: string) => { matches: boolean }, supports: (condition: string) => boolean,
 * maxVisits?: number }} deps - The media and support tests, and the visit cap.
 * @returns {RuleCollection} The rules, whether the walk stopped at the cap, and the number of unreadable sheets.
 */
export function collectStyleRules(sheets, deps) {
   /** @type {WalkState} The state of this walk. */
   const state = {
      rules: [],
      visits: 0,
      stopped: false,
      unread: 0,
      max: deps.maxVisits ?? RULE_VISIT_MAX,
      deps,
   };
   /** @type {LayerContext} The top of the layer tree, shared by every sheet. */
   const top = {
      node: {
         next: 0,
         rank: 0,
         children: new Map(),
      },
      ranks: [],
      names: [],
   };
   for (const sheet of sheets) {
      if (state.stopped) {
         break;
      }
      walkSheet(sheet, top, state);
   }
   return {
      rules: state.rules,
      stopped: state.stopped,
      sheetsUnread: state.unread,
   };
}

/**
 * Compare the layer arrays of two declarations. A missing rank is the implicit final layer.
 * @param {number[]} a - The layer ranks of one declaration.
 * @param {number[]} b - The layer ranks of the other.
 * @returns {number} Below 0 when a comes first, above 0 when b does, else 0.
 */
function compareLayers(a, b) {
   for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
      /** @type {number} The rank of a at this level. */
      const left = a[index] ?? Infinity;
      /** @type {number} The rank of b at this level. */
      const right = b[index] ?? Infinity;
      if (left !== right) {
         return left < right ? -1 : 1;
      }
   }
   return 0;
}

/**
 * Compare two declarations of one property in the cascade.
 * Algorithm: cascade sort order. Source: CSS Cascading and Inheritance Level 5, section 6.1 (importance, then
 * element-attached styles, then layers, then specificity per Selectors Level 4 section 17, then order of appearance).
 * A layer is the array of sibling ranks from the top; a missing rank is the implicit final layer (Cascade 5 section
 * 6.4: unlayered styles, at the top or directly inside a layer, come after that level's named layers), and important
 * declarations reverse the layer order.
 * @param {Declaration} a - One declaration.
 * @param {Declaration} b - The other declaration.
 * @returns {number} Above 0 when a wins, below 0 when b wins.
 */
export function compareDeclarations(a, b) {
   if (a.important !== b.important) {
      return a.important ? 1 : -1;
   }
   if (a.inline !== b.inline) {
      return a.inline ? 1 : -1;
   }
   /** @type {number} The layer comparison. */
   const layers = compareLayers(a.layer, b.layer);
   if (layers !== 0) {
      return a.important ? -layers : layers;
   }
   for (let index = 0; index < 3; index += 1) {
      if (a.specificity[index] !== b.specificity[index]) {
         return a.specificity[index] - b.specificity[index];
      }
   }
   return a.order - b.order;
}

/**
 * A candidate for a property: a declaration with the text and source needed to report it.
 * @typedef {object} Candidate
 * @property {Declaration} declaration - The cascade ranking.
 * @property {string} declared - The declared text.
 * @property {string} rule - The selector or "inline".
 * @property {string} [sheet] - The sheet path.
 * @property {string} [layer] - The dotted layer name.
 */

/**
 * Pick the name of a style that declares a property, the property itself first.
 * @param {CSSStyleDeclaration} style - The declarations.
 * @param {string} property - The wanted property.
 * @returns {string | null} The first of its declaring names that has a value, or null.
 */
function declaringName(style, property) {
   for (const name of DECLARING_NAMES[property] ?? [property]) {
      if (style.getPropertyValue(name) !== '') {
         return name;
      }
   }
   return null;
}

/**
 * Cut a selector to the result limit.
 * @param {string} selector - The selector text.
 * @returns {string} The selector, ending in an ellipsis when it was cut.
 */
function cutSelector(selector) {
   return selector.length > SELECTOR_MAX ? selector.slice(0, SELECTOR_MAX - 1) + '…' : selector;
}

/**
 * Find the rules that set a property of an element and pick the winner.
 * @param {Element} element - The element whose cascade is read.
 * @param {string} property - The CSS property name.
 * @param {{ rule: CollectedRule, name: string }[]} declaring - Every collected rule that declares the property.
 * @param {Map<string, import('~/bridge/inspect/specificity.js').Specificity>} cache - Specificities by selector.
 * @returns {Candidate | null} The winning candidate, or null when nothing declares the property for the element.
 */
function winnerFor(element, property, declaring, cache) {
   /** @type {Candidate | null} The best candidate so far. */
   let best = null;
   /**
    * Keep a candidate when it beats the best.
    * @param {Candidate} candidate - The candidate to test.
    * @returns {void}
    */
   const consider = (candidate) => {
      if (!best || compareDeclarations(candidate.declaration, best.declaration) > 0) {
         best = candidate;
      }
   };
   for (const { rule, name } of declaring) {
      /** @type {string | null} The matching selector with the highest specificity. */
      let selector = null;
      /** @type {import('~/bridge/inspect/specificity.js').Specificity | null} Its specificity. */
      let top = null;
      for (const text of rule.selectors) {
         /** @type {boolean} True when the element matches the selector. */
         let matches = false;
         try {
            matches = element.matches(text);
         } catch {
            continue;
         }
         if (!matches) {
            continue;
         }
         if (!cache.has(text)) {
            cache.set(text, specificity(text));
         }
         /** @type {import('~/bridge/inspect/specificity.js').Specificity} The selector's specificity. */
         const found = cache.get(text);
         if (
            top === null ||
            found[0] > top[0] ||
            (found[0] === top[0] && (found[1] > top[1] || (found[1] === top[1] && found[2] > top[2])))
         ) {
            selector = text;
            top = found;
         }
      }
      if (selector !== null) {
         consider({
            declaration: {
               important: rule.style.getPropertyPriority(name) === 'important',
               inline: false,
               layer: rule.layer,
               specificity: top,
               order: rule.order,
            },
            declared: rule.style.getPropertyValue(name),
            rule: cutSelector(selector),
            sheet: rule.sheet,
            ...(rule.layerName === undefined ? {} : { layer: rule.layerName }),
         });
      }
   }
   /** @type {CSSStyleDeclaration | undefined} The element's style attribute declarations. */
   const inline = element.style;
   /** @type {string | null} The inline name that declares the property. */
   const inlineName = inline ? declaringName(inline, property) : null;
   if (inlineName !== null) {
      consider({
         declaration: {
            important: inline.getPropertyPriority(inlineName) === 'important',
            inline: true,
            layer: [],
            specificity: [
               0,
               0,
               0,
            ],
            order: 0,
         },
         declared: inline.getPropertyValue(inlineName),
         rule: 'inline',
      });
   }
   return best;
}

/**
 * Find, for each inspected property, the rule that set it on an element.
 * Inherited properties with no declaration on the element are read from the nearest ancestor that has one.
 * @param {Element} element - The inspected element.
 * @param {RuleCollection} collection - The collected style rules.
 * @param {import('~/bridge/inspect/elements.js').InspectView} view - The browser view.
 * @returns {Record<string, RuleEntry>} One entry per property, keys in INSPECT_PROPERTIES order.
 */
export function findRules(element, collection, view) {
   /** @type {CSSStyleDeclaration} The element's computed style. */
   const computed = view.getComputedStyle(element);
   /** @type {Map<string, import('~/bridge/inspect/specificity.js').Specificity>} Specificities by selector text. */
   const cache = new Map();
   /** @type {Record<string, RuleEntry>} The rule entries by property. */
   const entries = {};
   for (const property of INSPECT_PROPERTIES) {
      /** @type {{ rule: CollectedRule, name: string }[]} The collected rules that declare the property. */
      const declaring = [];
      for (const rule of collection.rules) {
         /** @type {string | null} The name that declares the property in the rule. */
         const name = declaringName(rule.style, property);
         if (name !== null) {
            declaring.push({
               rule,
               name,
            });
         }
      }
      /** @type {string} The element's computed value. */
      const value = computed.getPropertyValue(property);
      /** @type {Candidate | null} The winner for the element. */
      let winner = winnerFor(element, property, declaring, cache);
      /** @type {string | undefined} The ancestor that supplies an inherited property. */
      let inherited;
      if (winner === null && INHERITED_PROPERTIES.includes(property)) {
         for (let ancestor = element.parentElement; ancestor && winner === null; ancestor = ancestor.parentElement) {
            winner = winnerFor(ancestor, property, declaring, cache);
            if (winner !== null) {
               inherited = shortPath(ancestor);
            }
         }
      }
      if (winner === null) {
         entries[property] = {
            value,
            rule: collection.stopped ? 'search stopped' : collection.sheetsUnread > 0 ? 'unknown' : 'none',
         };
      } else {
         entries[property] = {
            value,
            declared: winner.declared,
            rule: winner.rule,
            ...(winner.sheet === undefined ? {} : { sheet: winner.sheet }),
            ...(winner.layer === undefined ? {} : { layer: winner.layer }),
            ...(inherited === undefined ? {} : { inherited }),
         };
      }
   }
   return entries;
}
