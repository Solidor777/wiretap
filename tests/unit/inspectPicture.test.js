import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('html-to-image', () => ({ toCanvas: vi.fn() }));
vi.mock('~/bridge/inspect/capture.svelte.js', () => ({
   captureState: { status: 'off' },
   ensureCapture: vi.fn(),
   captureFrame: vi.fn(),
}));

const { toCanvas } = await import('html-to-image');
const { captureState, ensureCapture, captureFrame } = await import('~/bridge/inspect/capture.svelte.js');
const { buildFontCss, choosePictureMethod, isFullyVisible, takePicture } = await import('~/bridge/inspect/picture.js');

/**
 * Build a PNG data URL.
 * @param {number} length - Characters of base64 text after the PNG signature.
 * @returns {string} The data URL.
 */
const png = (length) => 'data:image/png;base64,iVBORw0KGgo' + 'A'.repeat(length);

/** The canvases the code under test made, in order. */
let made;
/** Number of toDataURL calls. */
let renders;
/** The signal of the call under test; `controller` aborts it. */
let signal;
/** Aborts the call under test. */
let controller;
/** The length of the next toDataURL text, after the PNG signature. */
let dataLength;

/**
 * Fake canvas factory: records each canvas and its draw calls.
 * @param {number} width - The pixel width the canvas is made with.
 * @param {number} height - The pixel height the canvas is made with.
 * @returns {object} The fake canvas.
 */
function createCanvas(width, height) {
   const draws = [];
   const canvas = {
      width,
      height,
      draws,
      getContext: () => ({ drawImage: (...args) => draws.push(args) }),
      toDataURL: () => {
         renders += 1;
         return png(dataLength);
      },
   };
   made.push(canvas);
   return canvas;
}

/**
 * A view with a 1280x720 viewport and the given rect for every element.
 * @param {object} rect - The box every element has.
 * @param {Element | null} hit - What every hit test returns.
 * @returns {object} The fake view.
 */
function viewOf(rect, hit) {
   return {
      getComputedStyle: () => ({}),
      rectOf: () => rect,
      viewport: () => ({ width: 1280, height: 720, scrollX: 0, scrollY: 0 }),
      elementFromPoint: () => hit,
   };
}

/**
 * A real element with one child, for the contains() check.
 * @returns {{ element: HTMLElement, child: HTMLElement }} The pair.
 */
function elementWithChild() {
   const element = document.createElement('div');
   const child = document.createElement('span');
   element.append(child);
   document.body.append(element);
   return { element, child };
}

beforeEach(() => {
   made = [];
   renders = 0;
   dataLength = 100;
   controller = new AbortController();
   signal = controller.signal;
   captureState.status = 'off';
   vi.mocked(ensureCapture).mockReset();
   vi.mocked(captureFrame).mockReset();
   vi.mocked(toCanvas).mockReset();
   vi.mocked(toCanvas).mockImplementation(async (element, options) => createCanvas(
      Math.floor(options.width * options.pixelRatio),
      Math.floor(options.height * options.pixelRatio),
   ));
});

describe('choosePictureMethod', () => {
   it('chooses exact in auto when sharing and visible, else redrawn', () => {
      expect(choosePictureMethod('auto', { sharing: true, visible: true, agent: false })).toBe('exact');
      expect(choosePictureMethod('auto', { sharing: true, visible: false, agent: false })).toBe('redrawn');
      expect(choosePictureMethod('redrawn', { sharing: true, visible: true, agent: false })).toBe('redrawn');
   });

   it('redraws in auto when sharing is off', () => {
      expect(choosePictureMethod('auto', { sharing: false, visible: true, agent: false })).toBe('redrawn');
   });

   it('refuses exact with CAPTURE_NOT_ALLOWED when sharing is off', () => {
      expect(() => choosePictureMethod('exact', { sharing: false, visible: true, agent: false })).toThrow(
         expect.objectContaining({
            code: 'CAPTURE_NOT_ALLOWED',
            message: 'Ask the GM to press Allow capture in the Wiretap tab.',
         }),
      );
      expect(() => choosePictureMethod('exact', { sharing: false, visible: true, agent: true })).toThrow(
         expect.objectContaining({ message: 'The agent browser could not start tab capture.' }),
      );
   });

   it('refuses exact with CAPTURE_NOT_VISIBLE when not fully visible', () => {
      expect(() => choosePictureMethod('exact', { sharing: true, visible: false, agent: false })).toThrow(
         expect.objectContaining({
            code: 'CAPTURE_NOT_VISIBLE',
            message: 'The element is not fully on screen and uncovered; pass method auto or redrawn.',
         }),
      );
   });
});

describe('isFullyVisible', () => {
   it('reads an element inside the viewport and on top as fully visible', () => {
      const { element, child } = elementWithChild();
      const rect = { x: 20, y: 20, width: 300, height: 200 };
      expect(isFullyVisible(element, viewOf(rect, child))).toBe(true);
   });

   it('reads an element past the viewport edge as not fully visible', () => {
      const { element, child } = elementWithChild();
      const rect = { x: 20, y: 600, width: 300, height: 200 };
      expect(isFullyVisible(element, viewOf(rect, child))).toBe(false);
   });

   it('reads a covered element as not fully visible', () => {
      const { element, child } = elementWithChild();
      const other = document.createElement('p');
      const rect = { x: 20, y: 20, width: 300, height: 200 };
      const view = viewOf(rect, child);
      // The fifth point (bottom right, inset 10 percent) is covered by an unrelated element.
      view.elementFromPoint = vi.fn((x, y) => (x === 290 && y === 200 ? other : child));
      expect(isFullyVisible(element, view)).toBe(false);
      expect(view.elementFromPoint).toHaveBeenCalledWith(170, 120);
      expect(view.elementFromPoint).toHaveBeenCalledWith(50, 40);
   });
});

describe('takePicture', () => {
   it('crops the frame at the frame-to-viewport ratio', async () => {
      const { element, child } = elementWithChild();
      const rect = { x: 100, y: 50, width: 600, height: 400 };
      const frame = { id: 'frame' };
      captureState.status = 'on';
      vi.mocked(captureFrame).mockResolvedValue({ frame, width: 2560, height: 1440 });
      const result = await takePicture(element, 'auto', { view: viewOf(rect, child), agent: false, createCanvas, signal, endsAt: Infinity });
      expect(made[0].draws).toEqual([[frame, 200, 100, 1200, 800, 0, 0, 1200, 800]]);
      expect(made[1]).toMatchObject({ width: 1200, height: 800 });
      expect(result).toEqual({ method: 'exact', scale: 0.5, data: expect.any(String) });
      expect(toCanvas).not.toHaveBeenCalled();
   });

   it('starts capture on an agent endpoint before choosing', async () => {
      const { element, child } = elementWithChild();
      const rect = { x: 100, y: 50, width: 600, height: 400 };
      const deps = { view: viewOf(rect, child), agent: true, createCanvas, signal, endsAt: Infinity };
      vi.mocked(ensureCapture).mockImplementation(async () => {
         captureState.status = 'on';
         return true;
      });
      vi.mocked(captureFrame).mockResolvedValue({ frame: {}, width: 1280, height: 720 });
      const result = await takePicture(element, 'auto', deps);
      expect(ensureCapture).toHaveBeenCalledTimes(1);
      expect(result.method).toBe('exact');
      captureState.status = 'off';
      await takePicture(element, 'redrawn', deps);
      expect(ensureCapture).toHaveBeenCalledTimes(1);
   });

   it('redraws a scaled window at its untransformed layout size', async () => {
      const { element } = elementWithChild();
      Object.defineProperty(element, 'offsetWidth', { value: 1000 });
      Object.defineProperty(element, 'offsetHeight', { value: 600 });
      const rect = { x: 0, y: 0, width: 500, height: 300 };
      const result = await takePicture(element, 'redrawn', { view: viewOf(rect, null), agent: false, createCanvas, signal, endsAt: Infinity });
      expect(toCanvas).toHaveBeenCalledWith(element, expect.objectContaining({
         pixelRatio: 1,
         width: 1000,
         height: 600,
      }));
      expect(result.scale).toBe(1);
   });

   it('never starts capture on a non-agent client, whatever method is asked', async () => {
      const { element, child } = elementWithChild();
      const rect = { x: 100, y: 50, width: 600, height: 400 };
      vi.mocked(captureFrame).mockResolvedValue({ frame: {}, width: 1280, height: 720 });
      for (const status of ['on', 'off']) {
         captureState.status = status;
         for (const method of ['auto', 'exact', 'redrawn']) {
            const deps = { view: viewOf(rect, child), agent: false, createCanvas, signal, endsAt: Infinity };
            await takePicture(element, method, deps).catch(() => {});
         }
      }
      expect(ensureCapture).not.toHaveBeenCalled();
   });

   it('redraws with html-to-image at a pixel ratio that keeps the longest side at 1280', async () => {
      const { element } = elementWithChild();
      Object.defineProperty(element, 'offsetWidth', { value: 2560 });
      Object.defineProperty(element, 'offsetHeight', { value: 400 });
      const rect = { x: 0, y: 0, width: 2560, height: 400 };
      const result = await takePicture(element, 'redrawn', { view: viewOf(rect, null), agent: false, createCanvas, signal, endsAt: Infinity });
      expect(toCanvas).toHaveBeenCalledWith(element, expect.objectContaining({
         pixelRatio: 0.5,
         width: 2560,
         height: 400,
         fontEmbedCSS: expect.any(String),
         style: expect.objectContaining({ left: '0px', top: '0px', insetInlineStart: '0px', insetBlockStart: '0px' }),
      }));
      expect(result).toEqual({ method: 'redrawn', scale: 2, data: expect.any(String) });
   });

   it('falls back to the redraw in auto when the exact capture throws', async () => {
      const { element, child } = elementWithChild();
      const rect = { x: 100, y: 50, width: 600, height: 400 };
      captureState.status = 'on';
      vi.mocked(captureFrame).mockRejectedValue(new Error('no frame'));
      const result = await takePicture(element, 'auto', { view: viewOf(rect, child), agent: false, createCanvas, signal, endsAt: Infinity });
      expect(result.method).toBe('redrawn');
   });

   it('returns failed CAPTURE_FAILED when the exact capture throws and exact was asked', async () => {
      const { element, child } = elementWithChild();
      const rect = { x: 100, y: 50, width: 600, height: 400 };
      captureState.status = 'on';
      vi.mocked(captureFrame).mockRejectedValue(new Error('no frame'));
      await expect(
         takePicture(element, 'exact', { view: viewOf(rect, child), agent: false, createCanvas, signal, endsAt: Infinity }),
      ).resolves.toEqual({ failed: 'CAPTURE_FAILED' });
      expect(toCanvas).not.toHaveBeenCalled();
   });

   it('returns failed CAPTURE_FAILED when the redraw throws', async () => {
      const { element } = elementWithChild();
      const rect = { x: 0, y: 0, width: 300, height: 200 };
      vi.mocked(toCanvas).mockRejectedValue(new Error('x'));
      await expect(
         takePicture(element, 'redrawn', { view: viewOf(rect, null), agent: false, createCanvas, signal, endsAt: Infinity }),
      ).resolves.toEqual({ failed: 'CAPTURE_FAILED' });
   });

   it('returns failed CAPTURE_FAILED for a zero-size element without drawing', async () => {
      const { element } = elementWithChild();
      const rect = { x: 0, y: 0, width: 0, height: 200 };
      await expect(
         takePicture(element, 'auto', { view: viewOf(rect, null), agent: true, createCanvas, signal, endsAt: Infinity }),
      ).resolves.toEqual({ failed: 'CAPTURE_FAILED' });
      expect(toCanvas).not.toHaveBeenCalled();
      expect(ensureCapture).not.toHaveBeenCalled();
      expect(made).toHaveLength(0);
   });

   it('shrinks by 0.85 and refuses with CAPTURE_TOO_LARGE after 6 renders', async () => {
      const { element } = elementWithChild();
      const rect = { x: 0, y: 0, width: 300, height: 200 };
      dataLength = 880001;
      await expect(
         takePicture(element, 'redrawn', { view: viewOf(rect, null), agent: false, createCanvas, signal, endsAt: Infinity }),
      ).rejects.toMatchObject({
         code: 'CAPTURE_TOO_LARGE',
         message: 'The picture does not fit the image size bound; inspect a smaller element.',
      });
      expect(renders).toBe(6);
      expect(toCanvas).toHaveBeenCalledTimes(1);
      // Each render after the first is 0.85 times the one before.
      expect(made.slice(1).map((canvas) => canvas.width)).toEqual([300, 255, 217, 184, 157, 133]);
   });

   it('returns failed CAPTURE_FAILED when encoding throws something else', async () => {
      const { element } = elementWithChild();
      const rect = { x: 0, y: 0, width: 300, height: 200 };
      const tainted = (width, height) => ({
         ...createCanvas(width, height),
         toDataURL: () => {
            throw new Error('tainted');
         },
      });
      await expect(
         takePicture(element, 'redrawn', { view: viewOf(rect, null), agent: false, createCanvas: tainted, signal, endsAt: Infinity }),
      ).resolves.toEqual({ failed: 'CAPTURE_FAILED' });
   });
});

describe('takePicture for a call that has ended', () => {
   it('neither captures nor redraws once the wait for sharing was aborted', async () => {
      const { element, child } = elementWithChild();
      const rect = { x: 100, y: 50, width: 600, height: 400 };
      vi.mocked(ensureCapture).mockImplementation(async () => {
         controller.abort();
         return false;
      });
      const pending = takePicture(element, 'auto', { view: viewOf(rect, child), agent: true, createCanvas, signal, endsAt: Infinity });
      await expect(pending).rejects.toBe(signal.reason);
      expect(ensureCapture).toHaveBeenCalledWith(signal);
      expect(captureFrame).not.toHaveBeenCalled();
      expect(toCanvas).not.toHaveBeenCalled();
   });

   it('does not fall back to the redraw when the abort ended the exact capture', async () => {
      const { element, child } = elementWithChild();
      const rect = { x: 100, y: 50, width: 600, height: 400 };
      captureState.status = 'on';
      vi.mocked(captureFrame).mockImplementation(async () => {
         controller.abort();
         throw new Error('no frame');
      });
      const pending = takePicture(element, 'auto', { view: viewOf(rect, child), agent: false, createCanvas, signal, endsAt: Infinity });
      await expect(pending).rejects.toBe(signal.reason);
      expect(captureFrame).toHaveBeenCalledWith(signal);
      expect(toCanvas).not.toHaveBeenCalled();
   });

   it('ends a redraw that passes the script limit while it blocks the page, where no abort can arrive', async () => {
      const { element } = elementWithChild();
      const rect = { x: 0, y: 0, width: 300, height: 200 };
      vi.mocked(toCanvas).mockImplementation(async (target, given) => {
         given.filter(target);
         return createCanvas(300, 200);
      });
      const deps = { view: viewOf(rect, null), agent: false, createCanvas, signal, endsAt: -1 };
      await expect(takePicture(element, 'redrawn', deps)).rejects.toMatchObject({ code: 'SCRIPT_TIMEOUT' });
      expect(renders).toBe(0);
   });

   it('gives the redraw hooks that stop it at each of its stages, and encodes nothing', async () => {
      const { element } = elementWithChild();
      const rect = { x: 0, y: 0, width: 300, height: 200 };
      let options;
      vi.mocked(toCanvas).mockImplementation(async (target, given) => {
         options = given;
         // Before the abort every hook lets the redraw go on.
         expect(given.filter(target)).toBe(true);
         expect(given.imagePlaceholder).toBeUndefined();
         expect(given.style.left).toBe('0px');
         controller.abort();
         return createCanvas(300, 200);
      });
      const pending = takePicture(element, 'redrawn', { view: viewOf(rect, null), agent: false, createCanvas, signal, endsAt: Infinity });
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(options.fetchRequestInit.signal).toBe(signal);
      expect(() => options.filter(element)).toThrow(signal.reason);
      expect(() => options.imagePlaceholder).toThrow(signal.reason);
      expect(() => options.style).toThrow(signal.reason);
      expect(renders).toBe(0);
   });
});

describe('buildFontCss', () => {
   /**
    * A fake style sheet whose rules are the given list.
    * @param {object[]} rules - The rules the sheet lists.
    * @param {string} [href] - The address the sheet was loaded from.
    * @returns {{ href: string, cssRules: object[] }} A sheet with an address and a rule list.
    */
   const sheet = (rules, href = 'http://localhost:30000/css/x.css') => ({ href, cssRules: rules });
   /**
    * A fake font-face rule.
    * @param {string} text - The CSS source of the rule.
    * @param {object} parent - The sheet the rule belongs to.
    * @returns {{ type: number, cssText: string, parentStyleSheet: object }} A font-face rule shape.
    */
   const fontRule = (text, parent) => ({ type: 5, cssText: text, parentStyleSheet: parent });

   it('embeds every same-origin font file as a data URL, resolved against its sheet', async () => {
      const load = vi.fn(async (url) => 'data:font/woff2;base64,' + url.length);
      const parent = sheet([]);
      parent.cssRules.push(
         fontRule('@font-face { font-family: A; src: url("../fonts/a.woff2") format("woff2"); }', parent),
         { type: 4, cssRules: [fontRule('@font-face { font-family: B; src: url(b.woff2); }', parent)] },
      );
      const css = await buildFontCss({ styleSheets: [parent], baseURI: 'http://localhost:30000/game' }, signal, load);
      expect(load).toHaveBeenCalledWith('http://localhost:30000/fonts/a.woff2', signal);
      expect(load).toHaveBeenCalledWith('http://localhost:30000/css/b.woff2', signal);
      expect(css).toContain('font-family: A');
      expect(css).toContain('font-family: B');
      expect(css).not.toContain('a.woff2');
   });

   it('skips a sheet it cannot read and a font file it cannot load', async () => {
      const unreadable = {
         href: 'http://other.example/x.css',
         get cssRules() {
            throw new Error('blocked');
         },
      };
      const parent = sheet([]);
      parent.cssRules.push(fontRule('@font-face { font-family: C; src: url(c.woff2); }', parent));
      const load = vi.fn(async () => null);
      const css = await buildFontCss({ styleSheets: [unreadable, parent], baseURI: 'http://localhost:30000/' }, signal, load);
      expect(css).toBe('');
   });

   it('loads no further font once the call was aborted', async () => {
      const parent = sheet([]);
      parent.cssRules.push(
         fontRule('@font-face { font-family: A; src: url(a.woff2); }', parent),
         fontRule('@font-face { font-family: B; src: url(b.woff2); }', parent),
      );
      const load = vi.fn(async () => {
         controller.abort();
         return null;
      });
      const pending = buildFontCss({ styleSheets: [parent], baseURI: 'http://localhost:30000/' }, signal, load);
      await expect(pending).rejects.toBe(signal.reason);
      expect(load).toHaveBeenCalledTimes(1);
   });
});
