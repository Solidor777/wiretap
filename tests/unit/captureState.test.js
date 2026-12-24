import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** @type {object} The fake track of the fake stream. */
let track;
/** @type {object} The fake stream getDisplayMedia grants. */
let stream;
/** @type {AbortSignal} The signal of a call that is never aborted. */
const signal = new AbortController().signal;
/** @type {import('vitest').Mock} The fake getDisplayMedia. */
let getDisplayMedia;

/**
 * Install a fresh fake mediaDevices whose getDisplayMedia grants a fresh fake stream.
 * @param {boolean} [present] - Whether navigator.mediaDevices exists.
 * @returns {void}
 */
function installMedia(present = true) {
   track = Object.assign(new EventTarget(), {
      stop: vi.fn(),
      getSettings: vi.fn(() => ({ displaySurface: 'browser' })),
   });
   stream = { getVideoTracks: () => [track], getTracks: () => [track] };
   getDisplayMedia = vi.fn().mockResolvedValue(stream);
   vi.stubGlobal('navigator', present ? { mediaDevices: { getDisplayMedia } } : {});
}

// The module is imported once, at collection time, with navigator.mediaDevices present. Its first transform is slow
// and a hook would be held to the hook timeout.
installMedia();
/** @type {object} The capture module, loaded with navigator.mediaDevices present. */
const capture = await import('~/bridge/inspect/capture.svelte.js');

describe('capture state', () => {
   beforeEach(() => {
      installMedia();
   });

   afterEach(() => {
      // The module keeps its stream and status between tests; stopping resets both.
      capture.stopCapture();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      vi.useRealTimers();
   });

   it('starts off and turns on after allowCapture', async () => {
      expect(capture.captureState.status).toBe('off');
      await capture.allowCapture();
      expect(getDisplayMedia).toHaveBeenCalledWith({ video: true, audio: false, preferCurrentTab: true });
      expect(capture.captureState.status).toBe('on');
   });

   it('marks a refused prompt as cancelled', async () => {
      getDisplayMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
      await capture.allowCapture();
      expect(capture.captureState.status).toBe('cancelled');
   });

   it('stops the tracks and turns off on stopCapture', async () => {
      await capture.allowCapture();
      capture.stopCapture();
      expect(track.stop).toHaveBeenCalled();
      expect(capture.captureState.status).toBe('off');
   });

   it('turns off when the track ends', async () => {
      await capture.allowCapture();
      track.dispatchEvent(new Event('ended'));
      expect(capture.captureState.status).toBe('off');
   });

   it('gives up on a request that never answers and stops a grant that comes later', async () => {
      vi.useFakeTimers();
      const { promise, resolve } = Promise.withResolvers();
      getDisplayMedia.mockReturnValue(promise);
      const pending = capture.ensureCapture(signal);
      await vi.advanceTimersByTimeAsync(capture.GRANT_WAIT_MS);
      await expect(pending).resolves.toBe(false);
      expect(capture.captureState.status).toBe('cancelled');
      resolve(stream);
      await vi.advanceTimersByTimeAsync(0);
      expect(track.stop).toHaveBeenCalledTimes(1);
      expect(capture.captureState.status).toBe('cancelled');
   });

   it('stops a grant that comes after the call was aborted', async () => {
      const { promise, resolve } = Promise.withResolvers();
      const controller = new AbortController();
      getDisplayMedia.mockReturnValue(promise);
      const pending = capture.ensureCapture(controller.signal);
      controller.abort();
      await expect(pending).resolves.toBe(false);
      resolve(stream);
      await vi.waitFor(() => expect(track.stop).toHaveBeenCalledTimes(1));
      expect(capture.captureState.status).toBe('cancelled');
   });

   it('keeps the grant for a call that still waits when another call was aborted', async () => {
      const { promise, resolve } = Promise.withResolvers();
      const controller = new AbortController();
      getDisplayMedia.mockReturnValue(promise);
      const aborted = capture.ensureCapture(controller.signal);
      const waiting = capture.ensureCapture(signal);
      controller.abort();
      await expect(aborted).resolves.toBe(false);
      resolve(stream);
      await expect(waiting).resolves.toBe(true);
      expect(track.stop).not.toHaveBeenCalled();
      expect(getDisplayMedia).toHaveBeenCalledTimes(1);
   });

   it('waits without a bound for a person who clicked Allow capture', async () => {
      vi.useFakeTimers();
      const { promise, resolve } = Promise.withResolvers();
      getDisplayMedia.mockReturnValue(promise);
      const click = capture.allowCapture();
      await vi.advanceTimersByTimeAsync(capture.GRANT_WAIT_MS * 100);
      expect(capture.captureState.status).toBe('off');
      resolve(stream);
      await click;
      expect(capture.captureState.status).toBe('on');
      expect(track.stop).not.toHaveBeenCalled();
   });

   it('starts once for two concurrent ensureCapture calls', async () => {
      const results = await Promise.all([capture.ensureCapture(signal), capture.ensureCapture(signal)]);
      expect(results).toEqual([true, true]);
      expect(getDisplayMedia).toHaveBeenCalledTimes(1);
   });

   it('starts once for two concurrent allowCapture calls', async () => {
      await Promise.all([capture.allowCapture(), capture.allowCapture()]);
      expect(getDisplayMedia).toHaveBeenCalledTimes(1);
      expect(capture.captureState.status).toBe('on');
   });

   it('starts once when allowCapture overlaps ensureCapture', async () => {
      await Promise.all([capture.ensureCapture(signal), capture.allowCapture()]);
      expect(getDisplayMedia).toHaveBeenCalledTimes(1);
   });

   it('discards a grant that is not this tab', async () => {
      track.getSettings.mockReturnValue({ displaySurface: 'monitor' });
      await capture.allowCapture();
      expect(track.stop).toHaveBeenCalled();
      expect(capture.captureState.status).toBe('cancelled');
      await expect(capture.captureFrame(signal)).rejects.toMatchObject({ code: 'CAPTURE_FAILED' });
   });

   it('refuses a frame read while off', async () => {
      await expect(capture.captureFrame(signal)).rejects.toMatchObject({ code: 'CAPTURE_FAILED' });
   });

   it('draws the first frame to a canvas of the video size and releases the video', async () => {
      await capture.allowCapture();
      const video = {
         muted: false,
         srcObject: null,
         videoWidth: 7,
         videoHeight: 5,
         play: vi.fn().mockResolvedValue(undefined),
         pause: vi.fn(),
         requestVideoFrameCallback: vi.fn((callback) => callback()),
      };
      const context = { drawImage: vi.fn() };
      const canvas = { width: 0, height: 0, getContext: vi.fn(() => context) };
      vi.spyOn(document, 'createElement').mockImplementation((tag) => (tag === 'video' ? video : canvas));
      const result = await capture.captureFrame(signal);
      expect(result).toEqual({ frame: canvas, width: 7, height: 5 });
      expect(canvas.width).toBe(7);
      expect(canvas.height).toBe(5);
      expect(video.muted).toBe(true);
      expect(video.pause).toHaveBeenCalled();
      expect(video.srcObject).toBeNull();
   });

   it('fails with CAPTURE_FAILED when no frame arrives and still releases the video', async () => {
      await capture.allowCapture();
      vi.useFakeTimers();
      const video = {
         play: vi.fn().mockResolvedValue(undefined),
         pause: vi.fn(),
         requestVideoFrameCallback: vi.fn(),
      };
      vi.spyOn(document, 'createElement').mockReturnValue(video);
      const pending = capture.captureFrame(signal);
      const assertion = expect(pending).rejects.toMatchObject({ code: 'CAPTURE_FAILED' });
      await vi.advanceTimersByTimeAsync(capture.FRAME_WAIT_MS);
      await assertion;
      expect(video.pause).toHaveBeenCalled();
      expect(video.srcObject).toBeNull();
   });

   it('stops waiting for the frame and releases the video when the call is aborted', async () => {
      await capture.allowCapture();
      vi.useFakeTimers();
      const controller = new AbortController();
      const video = {
         play: vi.fn(() => new Promise(() => {})),
         pause: vi.fn(),
         requestVideoFrameCallback: vi.fn(),
      };
      vi.spyOn(document, 'createElement').mockReturnValue(video);
      const pending = capture.captureFrame(controller.signal);
      controller.abort();
      await expect(pending).rejects.toMatchObject({ code: 'CAPTURE_FAILED' });
      expect(video.pause).toHaveBeenCalled();
      expect(video.srcObject).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
   });
});

describe('capture state without mediaDevices', () => {
   afterEach(() => {
      vi.unstubAllGlobals();
   });

   it('marks capture unavailable and disables the button without mediaDevices', async () => {
      installMedia(false);
      vi.resetModules();
      /** @type {object} A fresh copy of the module that loaded without mediaDevices. */
      const fresh = await import('~/bridge/inspect/capture.svelte.js');
      expect(fresh.captureState.status).toBe('unavailable');
      expect(await fresh.ensureCapture()).toBe(false);
   });
});
