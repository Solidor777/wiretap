import { ScriptError } from '~/bridge/scripts/registry.js';

/**
 * @typedef {'off' | 'on' | 'cancelled' | 'unavailable'} CaptureStatus
 */

/** @type {number} Longest wait, in milliseconds, for the first frame of the shared tab. */
export const FRAME_WAIT_MS = 1000;

/** @type {boolean} Whether this browser offers tab sharing at all. */
const supported = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia);

/** @type {{ status: CaptureStatus }} The reactive capture status the Wiretap tab shows. */
export const captureState = $state({ status: supported ? 'off' : 'unavailable' });

/** @type {MediaStream | null} The live tab-sharing stream, or null while capture is off. */
let stream = null;

/** @type {Promise<void> | null} The start in progress, shared by concurrent callers. */
let starting = null;

/**
 * Drop the stream and mark capture off. Called when sharing stops or the browser ends the track.
 * @returns {void}
 */
function clearStream() {
   stream = null;
   captureState.status = 'off';
}

/**
 * Ask the browser to share the current tab. The browser prompt needs a user gesture, so a GM tab calls this only
 * from the Allow capture button. A refused or dismissed prompt sets the status to 'cancelled'.
 * @returns {Promise<void>} Resolves once the prompt is answered.
 */
export async function allowCapture() {
   if (captureState.status === 'unavailable' || captureState.status === 'on') {
      return;
   }
   try {
      /** @type {MediaStream} The stream the browser granted. */
      const granted = await navigator.mediaDevices.getDisplayMedia({
         video: true,
         audio: false,
         preferCurrentTab: true,
      });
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
 * Make sure sharing is on, starting it when it is not. Concurrent calls share one start.
 * @returns {Promise<boolean>} True when sharing is on afterwards.
 */
export async function ensureCapture() {
   if (captureState.status === 'on') {
      return true;
   }
   if (captureState.status === 'unavailable') {
      return false;
   }
   if (!starting) {
      starting = allowCapture().finally(() => {
         starting = null;
      });
   }
   await starting;
   return captureState.status === 'on';
}

/**
 * Wait for the first video frame after play(). Rejects when none arrives within FRAME_WAIT_MS.
 * @param {HTMLVideoElement} video - The off-page video that is about to play.
 * @returns {Promise<void>} Resolves when a frame is ready to draw.
 */
function waitForFrame(video) {
   return new Promise((resolve, reject) => {
      /** @type {number} The timer that fails the wait. */
      const timer = setTimeout(() => {
         reject(new ScriptError('CAPTURE_FAILED', 'No frame arrived from the shared tab in time.'));
      }, FRAME_WAIT_MS);
      video.requestVideoFrameCallback(() => {
         clearTimeout(timer);
         resolve();
      });
   });
}

/**
 * Read one frame of the shared tab. The off-page video exists for this call only and is released before returning.
 * @returns {Promise<{ frame: HTMLCanvasElement, width: number, height: number }>} A canvas holding the frame and
 * its size in pixels (the viewport size).
 * @throws {ScriptError} CAPTURE_FAILED when sharing is off or no frame arrives in time.
 */
export async function captureFrame() {
   if (captureState.status !== 'on' || !stream) {
      throw new ScriptError('CAPTURE_FAILED', 'Tab capture is off. Ask the GM to click Allow capture.');
   }
   /** @type {HTMLVideoElement} The off-page video that plays the stream. */
   const video = document.createElement('video');
   video.muted = true;
   video.srcObject = stream;
   try {
      /** @type {Promise<void>} The frame wait, registered before play so the first frame is not missed. */
      const arrived = waitForFrame(video);
      arrived.catch(() => {});
      await video.play();
      await arrived;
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
