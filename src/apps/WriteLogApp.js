import { mount, unmount } from 'svelte';
import WriteLog from '~/components/WriteLog.svelte';
import { readWriteLog } from '~/bridge/writeLogRequest.js';

/**
 * The window where the GM reads the sidecar's write log: the mutating calls agents made, newest first. An
 * ApplicationV2 that mounts the WriteLog Svelte component into its content. It has no fixed `id`: the settings window
 * builds a new instance on every click of its menu button.
 * @extends {foundry.applications.api.ApplicationV2}
 */
export default class WriteLogApp extends foundry.applications.api.ApplicationV2 {

   /**
    * Handle returned by Svelte's mount(), retained so _onClose can unmount the component.
    * @type {object}
    */
   #mount = {};

   /**
    * Application options merged across the ApplicationV2 chain.
    * @type {object}
    */
   static DEFAULT_OPTIONS = {
      classes: ['wiretap-write-log'],
      window: {
         title: 'WIRETAP.WriteLog.Title',
         icon: 'fa-solid fa-list',
         resizable: true,
      },
      position: {
         width: 900,
         height: 600,
      },
   };

   /**
    * Build the props handed verbatim to _replaceHTML: the write log read and the opener of a listed document.
    * @param {object} context - The render context (unused).
    * @param {object} options - The render options bag.
    * @returns {Promise<object>} The props for the Svelte component: `read` and `openUuid`.
    */
   async _renderHTML(context, options) {
      return {
         read: readWriteLog,
         openUuid: (uuid) => fromUuid(uuid).then((document) => document?.sheet?.render(true)),
      };
   }

   /**
    * Mount the Svelte component into the window content on the first render only.
    * @param {object} result - The props returned by _renderHTML.
    * @param {HTMLElement} content - The content element to mount into.
    * @param {{ isFirstRender: boolean }} options - The render options bag.
    * @returns {void}
    */
   _replaceHTML(result, content, options) {
      if (options.isFirstRender) {
         this.#mount = mount(WriteLog, {
            target: content,
            props: result,
         });
      }
   }

   /**
    * Tear down the mounted component when the window closes.
    * @param {object} options - The close options bag.
    * @returns {void}
    */
   _onClose(options) {
      super._onClose(options);
      unmount(this.#mount, { outro: true });
   }
}
