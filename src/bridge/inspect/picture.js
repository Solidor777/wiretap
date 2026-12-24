/**
 * The picture of one inspected element: an exact crop of the shared tab, or a redraw made by html-to-image, encoded
 * as PNG within the image size bound.
 */

import { toCanvas } from 'html-to-image';
import { getBudget } from '$shared/budgets.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { captureFrame, captureState, ensureCapture } from '~/bridge/inspect/capture.svelte.js';
import { encodeWithin, IMAGE_BASE64_MAX } from '~/bridge/view/encode.js';

/**
 * A finished picture.
 * @typedef {object} Picture
 * @property {'exact' | 'redrawn'} method - How the picture was made.
 * @property {number} scale - CSS pixels per image pixel, rounded to 2 decimals.
 * @property {string} data - The base64 PNG data.
 */

/**
 * The state that decides the picture method.
 * @typedef {object} MethodState
 * @property {boolean} sharing - Whether tab sharing is on.
 * @property {boolean} visible - Whether the element is fully on screen and uncovered.
 * @property {boolean} agent - Whether this client is an agent endpoint.
 */

/**
 * What a picture needs from the page.
 * @typedef {object} PictureDeps
 * @property {import('~/bridge/inspect/elements.js').InspectView} view - The browser view.
 * @property {boolean} agent - Whether this client is an agent endpoint.
 * @property {AbortSignal} signal - The call's signal; an abort stops the picture at its next step.
 * @property {number} endsAt - When the script limit passes, on the `performance.now()` clock.
 * @property {(width: number, height: number) => PictureCanvas} [createCanvas] - Makes a canvas; defaults to a page
 * canvas.
 */

/**
 * A drawing surface: a canvas or an offscreen stand-in with the same calls.
 * @typedef {object} PictureCanvas
 * @property {number} width - Width in pixels.
 * @property {number} height - Height in pixels.
 * @property {(kind: '2d') => { drawImage: (...args: unknown[]) => void }} getContext - The 2D context.
 * @property {(type: string) => string} toDataURL - The data URL of the canvas.
 */

/** @type {number} The CSS type value of a font-face rule (CSSRule.FONT_FACE_RULE). */
const FONT_FACE_RULE = 5;

/** @type {number} The CSS type value of an import rule (CSSRule.IMPORT_RULE). */
const IMPORT_RULE = 3;

/**
 * The inline style the redraw puts on the cloned root. The html-to-image library copies the element's computed style
 * onto its clone, including the window's left and top, so the window would be drawn offset inside the picture and cut
 * off at the right and bottom; the logical inset properties are reset too because the copy lists them after left and
 * top and they would win. A dialog is centred with the same offsets and margins, so it needs the reset to appear at
 * all.
 * @type {Record<string, string>}
 */
const ROOT_RESET = {
   insetInlineStart: '0px',
   insetBlockStart: '0px',
   left: '0px',
   top: '0px',
   right: 'auto',
   bottom: 'auto',
   margin: '0px',
   transform: 'none',
   translate: 'none',
};

/** @type {{ code: string, message: string }} The refusal when no render of the picture fits the image size bound. */
const TOO_LARGE = {
   code: 'CAPTURE_TOO_LARGE',
   message: 'The picture does not fit the image size bound; inspect a smaller element.',
};

/**
 * Make the note that stands in for a picture that could not be made. Each failure gets its own object so a caller that
 * adds a property cannot change a later result.
 * @returns {{ failed: 'CAPTURE_FAILED' }} A new failed note.
 */
function failedNote() {
   return { failed: 'CAPTURE_FAILED' };
}

/**
 * Pick exact or redrawn from the request and the live state.
 * @param {'auto' | 'exact' | 'redrawn'} requested - The method the caller asked for.
 * @param {MethodState} state - Sharing, visibility and endpoint kind.
 * @returns {'exact' | 'redrawn'} The method to use.
 * @throws {ScriptError} CAPTURE_NOT_ALLOWED or CAPTURE_NOT_VISIBLE when exact was asked and cannot be done.
 */
export function choosePictureMethod(requested, state) {
   if (requested === 'redrawn') {
      return 'redrawn';
   }
   if (requested === 'exact') {
      if (!state.sharing) {
         throw new ScriptError(
            'CAPTURE_NOT_ALLOWED',
            state.agent
               ? 'The agent browser could not start tab capture.'
               : 'Ask the GM to press Allow capture in the Wiretap tab.',
         );
      }
      if (!state.visible) {
         throw new ScriptError(
            'CAPTURE_NOT_VISIBLE',
            'The element is not fully on screen and uncovered; pass method auto or redrawn.',
         );
      }
      return 'exact';
   }
   return state.sharing && state.visible ? 'exact' : 'redrawn';
}

/**
 * Tell whether an element is entirely inside the viewport and uncovered. Five points are hit-tested: the centre and
 * the corners of the box inset by 10 percent of its size; each must land on the element or one of its descendants.
 * @param {Element} element - The element to test.
 * @param {import('~/bridge/inspect/elements.js').InspectView} view - The browser view.
 * @returns {boolean} True when the element is fully on screen and uncovered.
 */
export function isFullyVisible(element, view) {
   /** @type {{ x: number, y: number, width: number, height: number }} The box in viewport pixels. */
   const rect = view.rectOf(element);
   /** @type {{ width: number, height: number }} The viewport size. */
   const viewport = view.viewport();
   if (
      rect.x < 0 ||
      rect.y < 0 ||
      rect.x + rect.width > viewport.width ||
      rect.y + rect.height > viewport.height
   ) {
      return false;
   }
   /** @type {number} The inset from the left and right edges. */
   const insetX = rect.width * 0.1;
   /** @type {number} The inset from the top and bottom edges. */
   const insetY = rect.height * 0.1;
   /** @type {[number, number][]} The points to hit-test. */
   const points = [
      [rect.x + rect.width / 2, rect.y + rect.height / 2],
      [rect.x + insetX, rect.y + insetY],
      [rect.x + rect.width - insetX, rect.y + insetY],
      [rect.x + insetX, rect.y + rect.height - insetY],
      [rect.x + rect.width - insetX, rect.y + rect.height - insetY],
   ];
   return points.every(([x, y]) => {
      /** @type {Element | null} The topmost element at the point. */
      const hit = view.elementFromPoint(x, y);
      return hit !== null && element.contains(hit);
   });
}

/**
 * Read a font file as a data URL.
 * @param {string} url - The absolute URL of the file.
 * @param {AbortSignal} signal - The call's signal; an abort ends the download.
 * @returns {Promise<string | null>} The data URL, or null when the file cannot be loaded.
 */
async function loadAsDataUrl(url, signal) {
   try {
      /** @type {Response} The response for the file. */
      const response = await fetch(url, { signal });
      if (!response.ok) {
         return null;
      }
      /** @type {Blob} The file contents. */
      const blob = await response.blob();
      return await new Promise((resolve, reject) => {
         /** @type {FileReader} The reader that encodes the blob. */
         const reader = new FileReader();
         reader.onload = () => resolve(String(reader.result));
         reader.onerror = () => reject(reader.error);
         reader.readAsDataURL(blob);
      });
   } catch {
      return null;
   }
}

/**
 * Collect the font-face rules of a style sheet list, entering imports and grouping rules. A sheet whose rules the
 * browser refuses to read (another origin) is skipped.
 * @param {{ cssRules: ArrayLike<object> }[]} sheets - The style sheets to walk.
 * @param {object[]} found - Receives each font-face rule.
 * @returns {void}
 */
function collectFontRules(sheets, found) {
   for (const sheet of sheets) {
      /** @type {ArrayLike<object>} The sheet's rules. */
      let rules;
      try {
         rules = sheet.cssRules;
      } catch {
         continue;
      }
      for (const rule of Array.from(rules)) {
         if (rule.type === FONT_FACE_RULE) {
            found.push(rule);
         } else if (rule.type === IMPORT_RULE) {
            if (rule.styleSheet) {
               collectFontRules([rule.styleSheet], found);
            }
         } else if (rule.cssRules) {
            collectFontRules([rule], found);
         }
      }
   }
}

/**
 * Build the CSS the redraw needs to keep the page's fonts: every font-face rule the page can read, with each font
 * file inlined as a data URL. The library cannot do this itself for Foundry's sheets, and an image drawn from SVG
 * cannot load files, so the fonts must travel inside the CSS. A rule with a file that cannot be loaded is left out.
 * @param {{ styleSheets: ArrayLike<object>, baseURI: string }} doc - The document to read.
 * @param {AbortSignal} signal - The call's signal; an abort stops the loads.
 * @param {(url: string, signal: AbortSignal) => Promise<string | null>} [load] - Reads one font file as a data URL.
 * @returns {Promise<string>} The CSS text; empty when no font could be read. Rejects with the abort reason when the
 * call ends.
 */
export async function buildFontCss(doc, signal, load = loadAsDataUrl) {
   /** @type {object[]} The font-face rules found. */
   const rules = [];
   collectFontRules(Array.from(doc.styleSheets), rules);
   /** @type {Map<string, Promise<string | null>>} The loads in flight or done, one per URL. */
   const loads = new Map();
   /** @type {string[]} The finished rules. */
   const parts = [];
   for (const rule of rules) {
      /** @type {string} The URL that relative font paths resolve against. */
      const base = rule.parentStyleSheet?.href ?? doc.baseURI;
      /** @type {string} The rule text, rewritten as the files load. */
      let text = rule.cssText;
      /** @type {boolean} Whether every file of the rule loaded. */
      let complete = true;
      for (const match of [...rule.cssText.matchAll(/url\((["']?)(.*?)\1\)/g)]) {
         if (match[2].startsWith('data:')) {
            continue;
         }
         /** @type {string} The absolute URL of the file. */
         const absolute = new URL(match[2], base).href;
         if (!loads.has(absolute)) {
            loads.set(absolute, load(absolute, signal));
         }
         /** @type {string | null} The file as a data URL. */
         const data = await loads.get(absolute);
         signal.throwIfAborted();
         if (data === null) {
            complete = false;
            break;
         }
         text = text.replace(match[0], () => 'url("' + data + '")');
      }
      if (complete) {
         parts.push(text);
      }
   }
   return parts.join('\n');
}

/**
 * Make a canvas of a size.
 * @param {number} width - Width in pixels.
 * @param {number} height - Height in pixels.
 * @returns {PictureCanvas} A new canvas.
 */
function newCanvas(width, height) {
   /** @type {HTMLCanvasElement} The canvas that is returned. */
   const canvas = globalThis.document.createElement('canvas');
   canvas.width = width;
   canvas.height = height;
   return canvas;
}

/**
 * Crop the element out of a frame of the shared tab.
 * @param {{ x: number, y: number, width: number, height: number }} rect - The element box in viewport pixels.
 * @param {import('~/bridge/inspect/elements.js').InspectView} view - The browser view.
 * @param {(width: number, height: number) => PictureCanvas} createCanvas - Makes a canvas.
 * @param {AbortSignal} signal - The call's signal.
 * @returns {Promise<PictureCanvas>} A canvas holding only the element.
 * @throws {ScriptError} CAPTURE_FAILED when the frame cannot be read.
 */
async function exactSource(rect, view, createCanvas, signal) {
   /** @type {{ frame: object, width: number, height: number }} One frame of the shared tab and its size. */
   const { frame, width, height } = await captureFrame(signal);
   /** @type {{ width: number, height: number }} The viewport size. */
   const viewport = view.viewport();
   /** @type {number} Frame pixels per viewport pixel across. */
   const ratioX = width / viewport.width;
   /** @type {number} Frame pixels per viewport pixel down. */
   const ratioY = height / viewport.height;
   /** @type {number} The crop width in frame pixels. */
   const cropWidth = Math.round(rect.width * ratioX);
   /** @type {number} The crop height in frame pixels. */
   const cropHeight = Math.round(rect.height * ratioY);
   /** @type {PictureCanvas} The canvas that receives the crop. */
   const canvas = createCanvas(cropWidth, cropHeight);
   canvas.getContext('2d').drawImage(
      frame,
      Math.round(rect.x * ratioX),
      Math.round(rect.y * ratioY),
      cropWidth,
      cropHeight,
      0,
      0,
      cropWidth,
      cropHeight,
   );
   return canvas;
}

/**
 * Stop a redraw whose call has ended. The clock is read beside the signal because the library clones a tree without
 * giving the page a turn: the timer that aborts the signal cannot run until the clone is done, and the clone of a
 * whole page full of windows takes longer than the script limit.
 * @param {PictureDeps} deps - The call's signal and the end of the script limit.
 * @returns {void}
 * @throws {ScriptError} SCRIPT_TIMEOUT when the script limit has passed; the abort reason when the call was aborted.
 */
function stopIfEnded({ signal, endsAt }) {
   signal.throwIfAborted();
   if (performance.now() > endsAt) {
      throw new ScriptError(
         'SCRIPT_TIMEOUT',
         'The redraw did not finish within the script limit; inspect a smaller element.',
      );
   }
}

/**
 * Redraw the element with html-to-image, from its own top-left corner, at a pixel ratio that keeps the longest side
 * within the image bound. The redraw is slow on a large window, so the source is drawn once per call to stay within
 * the 8 second script limit.
 *
 * The html-to-image library takes no abort signal for the redraw as a whole, so its options throw once the call has
 * ended, each at the stage that reads it: `filter` before each cloned node, `imagePlaceholder` when an image download
 * failed, `style` between the images and the drawing. The placeholder must throw after an abort: the library keeps the
 * placeholder of a failed download for the life of the page, so an image whose download was aborted would be missing
 * from every later picture. The library ignores that throw for a CSS background, and the read of `style` then stops it.
 * @param {Element} element - The element to draw.
 * @param {{ width: number, height: number }} rect - The element's untransformed layout size in CSS pixels, which is
 * the size the library draws because the root reset removes any transform.
 * @param {PictureDeps} deps - The call's signal and the end of the script limit.
 * @returns {Promise<PictureCanvas>} The canvas the library drew. Rejects when the call ends.
 */
async function redrawnSource(element, rect, deps) {
   /** @type {AbortSignal} The call's signal, which also ends the downloads. */
   const { signal } = deps;
   /** @type {number} The longest image side allowed. */
   const sideMax = getBudget('IMAGE_MAX_SIDE_PIXELS').value;
   /** @type {string} The page fonts as CSS; empty when they cannot be read, so the redraw falls back to defaults. */
   let fontEmbedCSS = '';
   try {
      fontEmbedCSS = await buildFontCss(globalThis.document, signal);
   } catch {
      signal.throwIfAborted();
      fontEmbedCSS = '';
   }
   return toCanvas(element, {
      pixelRatio: Math.min(1, sideMax / Math.max(rect.width, rect.height)),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      fontEmbedCSS,
      fetchRequestInit: { signal },
      filter: () => {
         stopIfEnded(deps);
         return true;
      },
      get imagePlaceholder() {
         stopIfEnded(deps);
         return undefined;
      },
      get style() {
         stopIfEnded(deps);
         return ROOT_RESET;
      },
   });
}

/**
 * Take the picture of one element.
 * @param {Element} element - The element to picture.
 * @param {'auto' | 'exact' | 'redrawn'} requested - The method the caller asked for.
 * @param {PictureDeps} deps - The browser view, whether this client is an agent endpoint, the call's signal and
 * time limit, and a canvas factory.
 * @returns {Promise<Picture | { failed: 'CAPTURE_FAILED' }>} The picture, or the failed note.
 * @throws {ScriptError} CAPTURE_NOT_ALLOWED, CAPTURE_NOT_VISIBLE, CAPTURE_TOO_LARGE or SCRIPT_TIMEOUT. Rejects with the
 * abort reason when the call ends.
 */
export async function takePicture(element, requested, deps) {
   /** @type {(width: number, height: number) => PictureCanvas} Makes a canvas. */
   const createCanvas = deps.createCanvas ?? newCanvas;
   /** @type {{ x: number, y: number, width: number, height: number }} The element box in viewport pixels. */
   const rect = deps.view.rectOf(element);
   if (!(rect.width > 0) || !(rect.height > 0)) {
      return failedNote();
   }
   /**
    * The untransformed layout size; the redraw draws this size because it resets the root transform. An element with
    * no layout size (an SVG element) falls back to its box.
    * @type {{ width: number, height: number }}
    */
   const layout = {
      width: element.offsetWidth || rect.width,
      height: element.offsetHeight || rect.height,
   };
   if (deps.agent && requested !== 'redrawn') {
      await ensureCapture(deps.signal);
      deps.signal.throwIfAborted();
   }
   /** @type {'exact' | 'redrawn'} The method in use; becomes 'redrawn' when an exact capture fails in auto. */
   let method = choosePictureMethod(requested, {
      sharing: captureState.status === 'on',
      visible: requested === 'redrawn' ? false : isFullyVisible(element, deps.view),
      agent: deps.agent,
   });
   /** @type {PictureCanvas | undefined} The canvas to encode. */
   let source;
   if (method === 'exact') {
      try {
         source = await exactSource(rect, deps.view, createCanvas, deps.signal);
      } catch {
         deps.signal.throwIfAborted();
         if (requested === 'exact') {
            return failedNote();
         }
         method = 'redrawn';
      }
   }
   try {
      source ??= await redrawnSource(element, layout, deps);
      deps.signal.throwIfAborted();
      /** @type {number} The scale that brings the longest source side within the image bound. */
      const base = Math.min(1, getBudget('IMAGE_MAX_SIDE_PIXELS').value / Math.max(source.width, source.height));
      /** @type {number} The width of the finished image. */
      let imageWidth = 0;
      /** @type {{ data: string }} The encoded picture. */
      const { data } = await encodeWithin(
         async (factor) => {
            /** @type {number} The width of this render. */
            const width = Math.max(1, Math.round(source.width * base * factor));
            /** @type {number} The height of this render. */
            const height = Math.max(1, Math.round(source.height * base * factor));
            /** @type {PictureCanvas} The canvas of this render. */
            const canvas = createCanvas(width, height);
            canvas.getContext('2d').drawImage(source, 0, 0, source.width, source.height, 0, 0, width, height);
            imageWidth = width;
            return canvas;
         },
         IMAGE_BASE64_MAX,
         TOO_LARGE,
      );
      return {
         method,
         scale: Math.round(((method === 'redrawn' ? layout.width : rect.width) / imageWidth) * 100) / 100,
         data,
      };
   } catch (error) {
      deps.signal.throwIfAborted();
      if (error instanceof ScriptError) {
         throw error;
      }
      return failedNote();
   }
}
