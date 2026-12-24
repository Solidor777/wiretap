/**
 * The shipped `inspect_element` script: layout numbers, the rule behind each style and an optional picture of one
 * rendered page element. The definition is in `inspectDefinitions.js`; the work is in `src/bridge/inspect/`.
 */

import { browserView, buildRow, childRows, fitReport, resolveTarget, shortPath } from '~/bridge/inspect/elements.js';
import { collectStyleRules, findRules } from '~/bridge/inspect/cascade.js';
import { takePicture } from '~/bridge/inspect/picture.js';
import { SCRIPT_TIMEOUT_MS } from '~/bridge/scripts/callTool.js';
import { ImageResult } from '~/bridge/scripts/imageResult.js';
import { INSPECT_TEXT_MAX_BYTES } from '~/bridge/scripts/inspectDefinitions.js';
import { ScriptError } from '~/bridge/scripts/registry.js';

/** @type {string} The id of the Foundry game board element, which a picture cannot cover. */
const BOARD_ID = 'board';

/**
 * Inspect the element the arguments name.
 * @param {{ selector?: string, window?: string, match?: number, depth?: number, picture?: boolean,
 * method?: 'auto' | 'exact' | 'redrawn' }} args - The validated arguments.
 * @param {import('~/bridge/scripts/ctx.js').ScriptContext} ctx - The call context; `ctx.dom.document` is the page.
 * @returns {Promise<object | ImageResult>} The match list, or the element's report; a report with a picture is paired
 * with one PNG.
 * @throws {ScriptError} ARGS_INVALID, ELEMENT_NOT_FOUND, CAPTURE_USE_VIEW_SCENE, CAPTURE_NOT_ALLOWED,
 * CAPTURE_NOT_VISIBLE, CAPTURE_TOO_LARGE or SCRIPT_TIMEOUT.
 */
export async function inspectElementHandler(args, ctx) {
   /** @type {number} When the script limit passes, on the `performance.now()` clock. */
   const endsAt = performance.now() + SCRIPT_TIMEOUT_MS;
   if (args.method !== undefined && args.picture !== true) {
      throw new ScriptError('ARGS_INVALID', 'method needs picture: true.');
   }
   /** @type {import('~/bridge/inspect/elements.js').InspectView} The browser view. */
   const view = browserView();
   /** @type {import('~/bridge/inspect/elements.js').Target} The element, or the list of matches. */
   const target = resolveTarget(
      {
         selector: args.selector,
         window: args.window,
         match: args.match,
      },
      {
         document: ctx.dom.document,
         view,
         foundry: globalThis.foundry,
         ui: globalThis.ui,
      },
   );
   if ('list' in target) {
      return {
         matches: target.matches,
         list: target.list,
      };
   }
   /** @type {Element} The element to inspect. */
   const element = target.element;
   if (args.picture === true && element.id === BOARD_ID) {
      throw new ScriptError('CAPTURE_USE_VIEW_SCENE', 'The game board is not captured here; use view_scene.');
   }
   /** @type {import('~/bridge/inspect/cascade.js').RuleCollection} The style rules of the page. */
   const collection = collectStyleRules(ctx.dom.document.styleSheets, {
      matchMedia: (query) => globalThis.matchMedia(query),
      supports: (condition) => globalThis.CSS.supports(condition),
   });
   /** @type {{ rows: import('~/bridge/inspect/elements.js').Row[], cut: number }} The child rows and the count cut. */
   const { rows, cut } = childRows(element, args.depth ?? 1, view);
   /** @type {'agent' | 'human'} The tab kind that answers: an agent browser inspects its own page, not the GM tab. */
   const endpoint = globalThis.game.settings.get('wiretap', 'endpointKind') === 'agent' ? 'agent' : 'human';
   /** @type {Record<string, unknown>} The text fields other than the children. */
   const base = {
      endpoint,
      element: {
         ...buildRow(element, view, false),
         path: shortPath(element),
         rules: findRules(element, collection, view),
      },
   };
   if (collection.sheetsUnread > 0) {
      base.sheetsUnread = collection.sheetsUnread;
   }
   if (collection.stopped) {
      base.ruleSearch = 'stopped';
   }
   /**
    * The picture taken, when asked.
    * @type {import('~/bridge/inspect/picture.js').Picture | { failed: 'CAPTURE_FAILED' } | undefined}
    */
   let picture;
   if (args.picture === true) {
      picture = await takePicture(element, args.method ?? 'auto', {
         view,
         agent: endpoint === 'agent',
         signal: ctx.signal,
         endsAt,
      });
      base.picture = 'failed' in picture
         ? picture
         : {
            method: picture.method,
            scale: picture.scale,
         };
   }
   /** @type {Record<string, unknown>} The report fitted to the text budget. */
   const report = fitReport(base, rows, cut, INSPECT_TEXT_MAX_BYTES);
   if (picture === undefined || 'failed' in picture) {
      return report;
   }
   return new ImageResult(report, [
      {
         data: picture.data,
         mimeType: 'image/png',
      },
   ]);
}
