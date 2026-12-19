import { ScriptError } from '~/bridge/scripts/registry.js';
import { utf8Bytes } from '$shared/utf8.js';

/**
 * An element box as [x, y, width, height] in page pixels (the viewport rect plus the page scroll), rounded.
 * @typedef {[number, number, number, number]} Box
 */

/**
 * The browser facts a row needs. Tests pass a fake because happy-dom lays nothing out.
 * @typedef {object} InspectView
 * @property {(element: Element) => CSSStyleDeclaration} getComputedStyle - The computed style of an element.
 * @property {(element: Element) => { x: number, y: number, width: number, height: number }} rectOf - The box in
 * viewport pixels.
 * @property {() => { width: number, height: number, scrollX: number, scrollY: number }} viewport - The viewport size
 * and the page scroll.
 * @property {(x: number, y: number) => Element | null} elementFromPoint - The topmost element at a viewport point.
 */

/**
 * One element's layout facts.
 * @typedef {object} Row
 * @property {string} tag - Lower-case tag name.
 * @property {string} [id] - The id attribute, when there is one.
 * @property {string} [classes] - The first 6 classes joined by spaces, then " +<n>" when there are more.
 * @property {Box} box - The box in page pixels.
 * @property {string} display - The computed display.
 * @property {string} [position] - Left out of child rows when "static".
 * @property {string} font - "<font-size> <first font family>", quotes removed, family cut to 40 characters.
 * @property {string} color - The computed text colour.
 * @property {string} [background] - The computed background-color; left out of child rows when "rgba(0, 0, 0, 0)".
 * @property {string} [hidden] - "display:none", "visibility", "zero size", "opacity 0" or "outside parent".
 * @property {string} [by] - The tag and id or first class of the ancestor that hides it, when that is not the element.
 * @property {{ scroll: [number, number], client: [number, number] }} [cut] - Present when content overflows a clipping
 * box.
 * @property {number} [depth] - Child rows only: 1 to 3.
 */

/** @typedef {{ match: number, tag: string, path: string, label: string, box: Box }} ListRow */

/** @typedef {{ element: Element, label: string } | { matches: number, list: ListRow[] }} Target */

/** @type {number} The most rows a match list holds. */
export const LIST_MAX = 10;

/** @type {number} The most child rows one inspection returns. */
export const CHILD_ROWS_MAX = 40;

/** @type {number} The most classes a row names. */
const CLASSES_MAX = 6;

/** @type {number} The most characters of a font family or a text label. */
const TEXT_MAX = 40;

/** @type {number} The raw text window of a label, in multiples of TEXT_MAX, cut before spaces are collapsed. */
const TEXT_WINDOW = 8;

/**
 * Build the view over the real window and document.
 * @returns {InspectView} An InspectView that reads window and document.
 */
export function browserView() {
   return {
      getComputedStyle: (element) => globalThis.getComputedStyle(element),
      rectOf: (element) => element.getBoundingClientRect(),
      viewport: () => ({
         width: globalThis.innerWidth,
         height: globalThis.innerHeight,
         scrollX: globalThis.scrollX,
         scrollY: globalThis.scrollY,
      }),
      elementFromPoint: (x, y) => globalThis.document.elementFromPoint(x, y),
   };
}

/**
 * Name one element by tag and id, else tag and first class, else tag alone.
 * @param {Element} element - The element to name.
 * @returns {string} For example "div#app-5", "section.window-content" or "p".
 */
function segmentOf(element) {
   /** @type {string} The lower-case tag name. */
   const tag = element.tagName.toLowerCase();
   if (element.id) {
      return tag + '#' + element.id;
   }
   /** @type {string | undefined} The first class. */
   const first = element.classList[0];
   return first ? tag + '.' + first : tag;
}

/**
 * Build a short path of an element and its two nearest ancestors, outermost first.
 * @param {Element} element - The innermost element of the path.
 * @returns {string} For example "div#app-5 > section.window-content > div.a".
 */
export function shortPath(element) {
   /** @type {string[]} The segments, innermost first. */
   const segments = [];
   /** @type {Element | null} The element being named. */
   let current = element;
   while (current && segments.length < 3) {
      segments.push(segmentOf(current));
      current = current.parentElement;
   }
   return segments.reverse().join(' > ');
}

/**
 * Read the box of an element in page pixels.
 * @param {Element} element - The element to measure.
 * @param {InspectView} view - The browser view.
 * @returns {Box} The rounded box.
 */
function boxOf(element, view) {
   /** @type {{ x: number, y: number, width: number, height: number }} The box in viewport pixels. */
   const rect = view.rectOf(element);
   /** @type {{ scrollX: number, scrollY: number }} The page scroll. */
   const { scrollX, scrollY } = view.viewport();
   return [
      Math.round(rect.x + scrollX),
      Math.round(rect.y + scrollY),
      Math.round(rect.width),
      Math.round(rect.height),
   ];
}

/**
 * Label an element for a list: its title attribute, else its aria-label, else the start of its text. The text is cut
 * to a window before whitespace is collapsed, so a long text is never normalised whole.
 * @param {Element} element - The matched element to label.
 * @returns {string} The label; empty when the element has none.
 */
function labelOf(element) {
   return (
      element.getAttribute('title') ||
      element.getAttribute('aria-label') ||
      (element.textContent ?? '').slice(0, TEXT_MAX * TEXT_WINDOW).replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX)
   );
}

/**
 * Give a match its label, reading the element only when the match has none yet.
 * @param {{ element: Element, label?: string }} entry - The match.
 * @returns {{ element: Element, label: string }} The match with its label.
 */
function labelled(entry) {
   return {
      element: entry.element,
      label: entry.label ?? labelOf(entry.element),
   };
}

/**
 * Turn matched elements into the rows of a match list.
 * @param {{ element: Element, label?: string }[]} entries - The matches in order.
 * @param {InspectView} view - The browser view.
 * @returns {ListRow[]} The first LIST_MAX rows, numbered from 1; only these are labelled.
 */
function listOf(entries, view) {
   return entries.slice(0, LIST_MAX).map((entry, index) => {
      /** @type {{ element: Element, label: string }} The match with its label. */
      const { element, label } = labelled(entry);
      return {
         match: index + 1,
         tag: element.tagName.toLowerCase(),
         path: shortPath(element),
         label,
         box: boxOf(element, view),
      };
   });
}

/**
 * Turn a list of matches and the optional match number into a target.
 * @param {{ element: Element, label?: string }[]} entries - The matches in order.
 * @param {number | undefined} match - The 1-based match to inspect.
 * @param {InspectView} view - The browser view.
 * @param {string} none - The refusal text for no match.
 * @param {string} noun - The plural noun for the count refusal.
 * @returns {Target} The one element, or the list.
 * @throws {ScriptError} ELEMENT_NOT_FOUND.
 */
function pick(entries, match, view, none, noun) {
   if (entries.length === 0) {
      throw new ScriptError('ELEMENT_NOT_FOUND', none);
   }
   if (match !== undefined) {
      if (match > entries.length) {
         throw new ScriptError('ELEMENT_NOT_FOUND', 'Only ' + entries.length + ' ' + noun + ' match.');
      }
      return labelled(entries[match - 1]);
   }
   if (entries.length === 1) {
      return labelled(entries[0]);
   }
   return {
      matches: entries.length,
      list: listOf(entries, view),
   };
}

/**
 * Read the rendered element of an application, whether ApplicationV2 or legacy.
 * @param {object} app - The application.
 * @returns {HTMLElement | null} The element, when the application is rendered and attached.
 */
function elementOfApp(app) {
   /** @type {unknown} The element property, an HTMLElement or a jQuery-like array. */
   const raw = app?.element;
   /** @type {unknown} The element itself. */
   const element = raw instanceof globalThis.HTMLElement ? raw : raw?.[0];
   return element instanceof globalThis.HTMLElement && element.isConnected ? element : null;
}

/**
 * List the open application windows that are rendered, each element once.
 * @param {{ foundry?: object, ui?: object }} deps - The Foundry globals.
 * @returns {{ element: Element, label: string }[]} The windows with their titles.
 */
function openWindows(deps) {
   /** @type {object[]} The ApplicationV2 instances then the legacy windows. */
   const apps = [
      ...(deps.foundry?.applications?.instances?.values() ?? []),
      ...Object.values(deps.ui?.windows ?? {}),
   ];
   /** @type {Set<Element>} The elements already listed. */
   const seen = new Set();
   /** @type {{ element: Element, label: string }[]} The windows found. */
   const windows = [];
   for (const app of apps) {
      /** @type {HTMLElement | null} The window's element. */
      const element = elementOfApp(app);
      if (element && !seen.has(element)) {
         seen.add(element);
         windows.push({
            element,
            label: String(app.title ?? ''),
         });
      }
   }
   return windows;
}

/**
 * Find the element to inspect, by CSS selector or by the title of an open window.
 * @param {{ selector?: string, window?: string, match?: number }} args - Exactly one of selector and window.
 * @param {{ document: Document, view: InspectView, foundry?: object, ui?: object }} deps - The page and its Foundry
 * globals.
 * @returns {Target} The one element, or the list of matches when several match and no match number was given.
 * @throws {ScriptError} ARGS_INVALID or ELEMENT_NOT_FOUND.
 */
export function resolveTarget(args, deps) {
   if ((args.selector === undefined) === (args.window === undefined)) {
      throw new ScriptError('ARGS_INVALID', 'Give exactly one of selector and window.');
   }
   if (args.selector !== undefined) {
      /** @type {Element[]} The elements the selector matches. */
      let found;
      try {
         found = [...deps.document.querySelectorAll(args.selector)];
      } catch (error) {
         if (error?.name === 'SyntaxError') {
            throw new ScriptError('ARGS_INVALID', 'selector is not a valid CSS selector.');
         }
         throw error;
      }
      return pick(
         found.map((element) => ({ element })),
         args.match,
         deps.view,
         'No element matches the selector.',
         'elements',
      );
   }
   /** @type {string} The wanted title, lower case. */
   const wanted = args.window.toLowerCase();
   /** @type {{ element: Element, label: string }[]} Every rendered window. */
   const windows = openWindows(deps);
   /** @type {{ element: Element, label: string }[]} The windows with exactly that title. */
   const exact = windows.filter((entry) => entry.label.toLowerCase() === wanted);
   /** @type {{ element: Element, label: string }[]} The exact matches, else the windows whose title contains it. */
   const entries = exact.length > 0 ? exact : windows.filter((entry) => entry.label.toLowerCase().includes(wanted));
   return pick(entries, args.match, deps.view, 'No open window has that title.', 'windows');
}

/**
 * Tell whether an overflow value clips content.
 * @param {CSSStyleDeclaration} style - The computed style.
 * @returns {boolean} True when overflow-x or overflow-y is not visible.
 */
function clips(style) {
   return style.overflowX !== 'visible' || style.overflowY !== 'visible';
}

/**
 * Tell whether two boxes share any area.
 * @param {{ x: number, y: number, width: number, height: number }} first - One box.
 * @param {{ x: number, y: number, width: number, height: number }} second - The other box.
 * @returns {boolean} True when they overlap.
 */
function intersects(first, second) {
   return (
      first.x < second.x + second.width &&
      second.x < first.x + first.width &&
      first.y < second.y + second.height &&
      second.y < first.y + first.height
   );
}

/**
 * The computed properties whose value, when not "none", makes an element the containing block of its absolute and
 * fixed descendants.
 * @type {string[]}
 */
const BLOCK_PROPERTIES = [
   'transform',
   'translate',
   'rotate',
   'scale',
   'perspective',
   'filter',
   'backdropFilter',
];

/**
 * Matches a will-change list that names a property which, when set, makes a containing block. Whole names only, so
 * `will-change: opacity` does not match and `backdrop-filter` needs its own alternative.
 * @type {RegExp}
 */
const WILL_CHANGE_BLOCK =
   /(?:^|[\s,])(?:transform|translate|rotate|scale|perspective|filter|backdrop-filter|contain)(?=[\s,]|$)/;

/**
 * Tell whether an element is the containing block of absolute and fixed descendants through a transform, a filter,
 * containment or will-change, rather than through its position.
 * Source: CSS Positioned Layout Module Level 3, containing blocks of positioned boxes; CSS Transforms Level 1 and 2
 * (transform, and the individual translate, rotate, scale and perspective properties); Filter Effects Level 1 and 2
 * (filter and backdrop-filter); CSS Containment Level 2 (layout, paint, strict and content containment); CSS
 * Containment Level 3 (container-type size or inline-size, which apply layout containment); CSS Will Change Level 1
 * (naming a property that would make a containing block in will-change does the same).
 * @param {CSSStyleDeclaration} style - The computed style.
 * @returns {boolean} True when the element establishes such a containing block.
 */
function establishesBlock(style) {
   return (
      BLOCK_PROPERTIES.some((name) => style[name] !== 'none') ||
      /layout|paint|strict|content/.test(style.contain) ||
      /size/.test(style.containerType) ||
      WILL_CHANGE_BLOCK.test(style.willChange)
   );
}

/**
 * Find the nearest element whose clip can hide an element: the first ancestor that is, or contains, the element's
 * containing block and whose overflow is not visible. Algorithm: CSS 2.1 section 11.1.1 says the overflow property
 * affects the clipping of all of an element's content except any descendant whose containing block is the viewport or
 * an ancestor of the element. The containing block is found by CSS 2.1 section 10.1 and CSS Positioned Layout Level 3.
 * An in-flow element has its parent as containing block; an
 * absolute one has the nearest positioned ancestor, or one that establishes a block through establishesBlock; a fixed
 * one has only an ancestor that establishes a block, else the viewport, which clips nothing here.
 * @param {Element} element - The element to test.
 * @param {InspectView} view - The browser view.
 * @returns {Element | null} The clipping ancestor, or null when no ancestor clips the element.
 */
function clippingAncestor(element, view) {
   /** @type {string} The element's computed position. */
   const position = view.getComputedStyle(element).position;
   /** @type {Element | null} The containing block element; null for the viewport. */
   let block = element.parentElement;
   if (position === 'absolute' || position === 'fixed') {
      while (block) {
         /** @type {CSSStyleDeclaration} The candidate's computed style. */
         const style = view.getComputedStyle(block);
         /** @type {boolean} True when the candidate has a box and is positioned or makes a containing block. */
         const makesBlock = style.display !== 'contents' &&
            ((position === 'absolute' && style.position !== 'static') || establishesBlock(style));
         if (makesBlock) {
            break;
         }
         block = block.parentElement;
      }
   }
   for (; block; block = block.parentElement) {
      /** @type {CSSStyleDeclaration} The candidate's computed style. */
      const style = view.getComputedStyle(block);
      if (style.display !== 'contents' && clips(style)) {
         return block;
      }
   }
   return null;
}

/**
 * Find why an element is hidden: the first reason that applies, and the ancestor to blame when it is not the element.
 * @param {Element} element - The element to test.
 * @param {InspectView} view - The browser view.
 * @returns {{ hidden: string, by?: string } | null} The reason, or null when the element shows.
 */
function hiddenReason(element, view) {
   /** @type {Element[]} The element then its ancestors, nearest first. */
   const chain = [];
   for (let current = element; current; current = current.parentElement) {
      chain.push(current);
   }
   /**
    * Make a reason, naming the ancestor when it is not the element.
    * @param {string} hidden - The reason text.
    * @param {Element} culprit - The element that has the cause.
    * @returns {{ hidden: string, by?: string }} The reason, with `by` only when the culprit is an ancestor.
    */
   const reason = (hidden, culprit) => (culprit === element
      ? { hidden }
      : {
         hidden,
         by: segmentOf(culprit),
      });
   /** @type {Element | undefined} The first element in the chain whose display is none. */
   const none = chain.find((link) => view.getComputedStyle(link).display === 'none');
   if (none) {
      return reason('display:none', none);
   }
   /** @type {string} The computed visibility. */
   const visibility = view.getComputedStyle(element).visibility;
   if (visibility === 'hidden' || visibility === 'collapse') {
      return { hidden: 'visibility' };
   }
   /** @type {boolean} True for display: contents, which has no box of its own while its children show. */
   const boxless = view.getComputedStyle(element).display === 'contents';
   /** @type {{ x: number, y: number, width: number, height: number }} The element's box. */
   const rect = view.rectOf(element);
   if (!boxless && (rect.width === 0 || rect.height === 0)) {
      return { hidden: 'zero size' };
   }
   /** @type {Element | undefined} The first element in the chain with opacity 0. */
   const faded = chain.find((link) => Number(view.getComputedStyle(link).opacity) === 0);
   if (faded) {
      return reason('opacity 0', faded);
   }
   /** @type {Element | null} The ancestor whose clip applies to the element. */
   const clipper = boxless ? null : clippingAncestor(element, view);
   if (clipper && !intersects(rect, view.rectOf(clipper))) {
      return reason('outside parent', clipper);
   }
   return null;
}

/**
 * Build the layout row of one element.
 * @param {Element} element - The element to describe.
 * @param {InspectView} view - The browser view.
 * @param {boolean} child - True for a child row, which leaves out a static position and a transparent background.
 * @returns {Row} The layout facts, with hidden, by and cut when they apply.
 */
export function buildRow(element, view, child) {
   /** @type {CSSStyleDeclaration} The computed style. */
   const style = view.getComputedStyle(element);
   /** @type {string[]} The element's classes. */
   const classes = [...element.classList];
   /** @type {string} The first font family without quotes. */
   const family = style.fontFamily.split(',')[0].trim().replace(/["']/g, '').slice(0, TEXT_MAX);
   /** @type {Row} The row under construction. */
   const row = { tag: element.tagName.toLowerCase() };
   if (element.id) {
      row.id = element.id;
   }
   if (classes.length > 0) {
      row.classes =
         classes.slice(0, CLASSES_MAX).join(' ') +
         (classes.length > CLASSES_MAX ? ' +' + (classes.length - CLASSES_MAX) : '');
   }
   row.box = boxOf(element, view);
   row.display = style.display;
   if (!child || style.position !== 'static') {
      row.position = style.position;
   }
   row.font = style.fontSize + ' ' + family;
   row.color = style.color;
   if (!child || style.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      row.background = style.backgroundColor;
   }
   Object.assign(row, hiddenReason(element, view));
   if (
      clips(style) &&
      (element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight)
   ) {
      row.cut = {
         scroll: [
            element.scrollWidth,
            element.scrollHeight,
         ],
         client: [
            element.clientWidth,
            element.clientHeight,
         ],
      };
   }
   return row;
}

/**
 * Build the rows of an element's descendants in document order, down to a depth, capped at CHILD_ROWS_MAX.
 * @param {Element} element - The element whose children get rows.
 * @param {number} depth - How many levels of children to include, 0 to 3.
 * @param {InspectView} view - The browser view.
 * @returns {{ rows: Row[], cut: number }} The kept rows and how many more there were.
 */
export function childRows(element, depth, view) {
   /** @type {{ element: Element, depth: number }[]} Every descendant within the depth, pre-order. */
   const found = [];
   /**
    * Add the children of a parent, then their children in turn.
    * @param {Element} parent - The element whose children are added.
    * @param {number} level - The level of the parent's children.
    * @returns {void}
    */
   const walk = (parent, level) => {
      if (level > depth) {
         return;
      }
      for (const node of parent.children) {
         found.push({
            element: node,
            depth: level,
         });
         walk(node, level + 1);
      }
   };
   walk(element, 1);
   return {
      rows: found
         .slice(0, CHILD_ROWS_MAX)
         .map((entry) => ({
            ...buildRow(entry.element, view, true),
            depth: entry.depth,
         })),
      cut: Math.max(0, found.length - CHILD_ROWS_MAX),
   };
}

/**
 * Build the text part, cutting child rows from the end until the serialized text fits the budget.
 * @param {Record<string, unknown>} base - The fields other than the children.
 * @param {Row[]} rows - The child rows in order.
 * @param {number} alreadyCut - Rows left out before this call, counted into rowsCut.
 * @param {number} budget - The most UTF-8 bytes the serialized text may have.
 * @returns {Record<string, unknown>} The base fields, the kept children and, when any row was cut, rowsCut.
 */
export function fitReport(base, rows, alreadyCut, budget) {
   /**
    * Build the text with the first rows.
    * @param {number} kept - How many rows are kept.
    * @returns {Record<string, unknown>} The base, the kept rows and the cut count when it is above 0.
    */
   const textWith = (kept) => {
      /** @type {number} The rows left out in all. */
      const cut = alreadyCut + rows.length - kept;
      return {
         ...base,
         children: rows.slice(0, kept),
         ...(cut > 0 ? { rowsCut: cut } : {}),
      };
   };
   if (utf8Bytes(JSON.stringify(textWith(rows.length))) <= budget) {
      return textWith(rows.length);
   }
   /** @type {number} The most rows known to fit. */
   let low = 0;
   /** @type {number} The fewest rows known not to fit. */
   let high = rows.length;
   while (high - low > 1) {
      /** @type {number} The count tried next. */
      const middle = Math.floor((low + high) / 2);
      if (utf8Bytes(JSON.stringify(textWith(middle))) <= budget) {
         low = middle;
      } else {
         high = middle;
      }
   }
   return textWith(low);
}
