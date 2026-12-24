import { ScriptError } from '~/bridge/scripts/registry.js';

/**
 * @typedef {'off' | 'on' | 'cancelled' | 'unavailable'} CaptureStatus
 */

/** @type {number} Longest wait, in milliseconds, for the first frame of the shared tab. */
export const FRAME_WAIT_MS = 1000;

/**
 * Longest wait, in milliseconds, of an automatic picture for the browser's answer to a share request. With no answer
 * the picture is redrawn, so the wait and the redraw share the 8,000 ms script limit: a grant was measured at 240 to
 * 281 ms in 14 of 15 tries and at 4,723 ms in one, which this wait gives up on, and the redraw of the whole page with
 * no window open at up to 5,110 ms (`docs/experiments/2026-12-18-element-capture-readings.md`, R9).
 * @type {number}
 */
export const GRANT_WAIT_MS = 2000;

/** @type {boolean} Whether this browser offers tab sharing at all. */
const supported = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia);

/** @type {{ status: CaptureStatus }} The reactive capture status the Wiretap tab shows. */
export const captureState = $state({ status: supported ? 'off' : 'unavailable' });

/** @type {MediaStream | null} The live tab-sharing stream, or null while capture is off. */
let stream = null;

/** @type {Promise<void> | null} The start in progress, shared by concurrent callers. */
let starting = null;

/** @type {number} The callers that wait for the start in progress; a grant that comes when none waits is stopped. */
let waiting = 0;

/**
 * Drop the stream and mark capture off. Called when sharing stops or the browser ends the track.
 * @returns {void}
 */
function clearStream() {
   stream = null;
   captureState.status = 'off';
}

/**
 * Ask the browser for a share of the current tab. A grant of anything else (a window or a screen) is stopped and
 * discarded, so a picture can only ever show this tab, and so is a grant no caller waits for any more. A refused or
 * dismissed prompt sets the status to 'cancelled'.
 * @returns {Promise<void>} Resolves once the prompt is answered.
 */
async function startCapture() {
   try {
      /** @type {MediaStream} The stream the browser granted. */
      const granted = await navigator.mediaDevices.getDisplayMedia({
         video: true,
         audio: false,
         preferCurrentTab: true,
      });
      /** @type {boolean} Whether every video track shares a browser tab. */
      const isTab = granted.getVideoTracks().every((track) => track.getSettings().displaySurface === 'browser');
      if (!isTab || waiting === 0) {
         for (const track of granted.getTracks()) {
            track.stop();
         }
         stream = null;
         captureState.status = 'cancelled';
         return;
      }
      // A stream that replaces a live one stops the old tracks first, so no share is left running unreachable.
      if (stream) {
         for (const track of stream.getTracks()) {
            track.stop();
         }
      }
      stream = granted;
      for (const track of granted.getVideoTracks()) {
         track.addEventListener('ended', () => {
            if (stream === granted) {
               clearStream();
            }
         });
      }
      captureState.status = 'on';
   } catch {
      stream = null;
      captureState.status = 'cancelled';
   }
}

/**
 * Join the start in progress, or begin one, and wait for its answer. When the last caller gives up before the answer,
 * the status is 'cancelled', as after a refusal.
 * @param {Promise<void>} [giveUp] - Ends this caller's wait when it resolves; without it the wait has no bound.
 * @returns {Promise<void>} Resolves once the prompt is answered or the caller gave up.
 */
async function joinStart(giveUp) {
   starting ??= startCapture().finally(() => {
      starting = null;
   });
   waiting += 1;
   try {
      await (giveUp ? Promise.race([starting, giveUp]) : starting);
   } finally {
      waiting -= 1;
      if (waiting === 0 && starting) {
         captureState.status = 'cancelled';
      }
   }
}

/**
 * Ask the browser to share the current tab. The browser prompt needs a user gesture, so a GM tab calls this only
 * from the Allow capture button. Overlapping calls share one start and one prompt. The wait has no bound, because a
 * person may take their time in the browser's dialog.
 * @returns {Promise<void>} Resolves once the prompt is answered.
 */
export async function allowCapture() {
   if (captureState.status === 'unavailable' || captureState.status === 'on') {
      return;
   }
   await joinStart();
}

/**
 * Stop sharing: stops every track and sets the status to 'off'.
 * @returns {void}
 */
export function stopCapture() {
   if (stream) {
      for (const track of stream.getTracks()) {
         track.stop();
      }
   }
   clearStream();
}

/**
 * Make sure sharing is on, starting it when it is not. This starts sharing for any caller, so only callers on an
 * agent endpoint may call it; the human GM tab starts sharing only from the Allow capture button. Concurrent calls
 * share one start. A caller gives up after `GRANT_WAIT_MS` or when its call ends.
 * @param {AbortSignal} signal - The call's signal; an abort ends the wait.
 * @returns {Promise<boolean>} True when sharing is on afterwards.
 */
export async function ensureCapture(signal) {
   if (captureState.status === 'on') {
      return true;
   }
   if (captureState.status === 'unavailable') {
      return false;
   }
   /** @type {PromiseWithResolvers<void>} Resolves when this caller stops waiting. */
   const giveUp = Promise.withResolvers();
   /** @type {number} The timer that bounds the wait. */
   const timer = setTimeout(giveUp.resolve, GRANT_WAIT_MS);
   signal.addEventListener('abort', giveUp.resolve, { once: true });
   try {
      await joinStart(giveUp.promise);
   } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', giveUp.resolve);
   }
   return captureState.status === 'on';
}

/**
 * Wait for the first video frame after play(). Rejects when none arrives within FRAME_WAIT_MS or the call ends.
 * @param {HTMLVideoElement} video - The off-page video that is about to play.
 * @param {AbortSignal} signal - The call's signal.
 * @returns {Promise<void>} Resolves when a frame is ready to draw.
 */
function waitForFrame(video, signal) {
   return new Promise((resolve, reject) => {
      /**
       * End the wait when the call ends.
       * @returns {void}
       */
      const onAbort = () => {
         clearTimeout(timer);
         reject(signal.reason);
      };
      /** @type {number} The timer that fails the wait. */
      const timer = setTimeout(() => {
         signal.removeEventListener('abort', onAbort);
         reject(new ScriptError('CAPTURE_FAILED', 'No frame arrived from the shared tab in time.'));
      }, FRAME_WAIT_MS);
      signal.addEventListener('abort', onAbort, { once: true });
      video.requestVideoFrameCallback(() => {
         clearTimeout(timer);
         signal.removeEventListener('abort', onAbort);
         resolve();
      });
   });
}

/**
 * Read one frame of the shared tab. The off-page video exists for this call only and is released before returning.
 * @param {AbortSignal} signal - The call's signal; an abort ends the wait for the frame.
 * @returns {Promise<{ frame: HTMLCanvasElement, width: number, height: number }>} A canvas holding the frame and
 * its size in pixels (videoWidth by videoHeight of the shared frame).
 * @throws {ScriptError} CAPTURE_FAILED when sharing is off, no frame arrives in time or the call ends.
 */
export async function captureFrame(signal) {
   if (captureState.status !== 'on' || !stream) {
      throw new ScriptError('CAPTURE_FAILED', 'Tab capture is off. Ask the GM to click Allow capture.');
   }
   /** @type {HTMLVideoElement} The off-page video that plays the stream. */
   const video = document.createElement('video');
   video.muted = true;
   video.srcObject = stream;
   try {
      // The frame wait is registered before play so the first frame is not missed, and it bounds a play that hangs.
      await Promise.all([
         waitForFrame(video, signal),
         video.play(),
      ]);
      /** @type {number} Frame width in pixels. */
      const width = video.videoWidth;
      /** @type {number} Frame height in pixels. */
      const height = video.videoHeight;
      /** @type {HTMLCanvasElement} The canvas that receives the frame. */
      const frame = document.createElement('canvas');
      frame.width = width;
      frame.height = height;
      frame.getContext('2d').drawImage(video, 0, 0, width, height);
      return { frame, width, height };
   } catch (error) {
      if (error instanceof ScriptError) {
         throw error;
      }
      throw new ScriptError('CAPTURE_FAILED', `The shared tab could not be read: ${error?.message ?? error}`);
   } finally {
      video.pause();
      video.srcObject = null;
   }
}
