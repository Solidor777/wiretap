import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/** @type {object} The fake track of the fake stream. */
let track;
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
   const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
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

   it('starts once for two concurrent ensureCapture calls', async () => {
      const results = await Promise.all([capture.ensureCapture(), capture.ensureCapture()]);
      expect(results).toEqual([true, true]);
      expect(getDisplayMedia).toHaveBeenCalledTimes(1);
   });

   it('starts once for two concurrent allowCapture calls', async () => {
      await Promise.all([capture.allowCapture(), capture.allowCapture()]);
      expect(getDisplayMedia).toHaveBeenCalledTimes(1);
      expect(capture.captureState.status).toBe('on');
   });

   it('starts once when allowCapture overlaps ensureCapture', async () => {
      await Promise.all([capture.ensureCapture(), capture.allowCapture()]);
      expect(getDisplayMedia).toHaveBeenCalledTimes(1);
   });

   it('discards a grant that is not this tab', async () => {
      track.getSettings.mockReturnValue({ displaySurface: 'monitor' });
      await capture.allowCapture();
      expect(track.stop).toHaveBeenCalled();
      expect(capture.captureState.status).toBe('cancelled');
      await expect(capture.captureFrame()).rejects.toMatchObject({ code: 'CAPTURE_FAILED' });
   });

   it('refuses a frame read while off', async () => {
      await expect(capture.captureFrame()).rejects.toMatchObject({ code: 'CAPTURE_FAILED' });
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
      const result = await capture.captureFrame();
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
      const pending = capture.captureFrame();
      const assertion = expect(pending).rejects.toMatchObject({ code: 'CAPTURE_FAILED' });
      await vi.advanceTimersByTimeAsync(capture.FRAME_WAIT_MS);
      await assertion;
      expect(video.pause).toHaveBeenCalled();
      expect(video.srcObject).toBeNull();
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
