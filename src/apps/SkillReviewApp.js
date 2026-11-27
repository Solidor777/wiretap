import { mount, unmount } from 'svelte';
import SkillReview from '~/components/SkillReview.svelte';
import { readBridgeSettings } from '~/bridge/bridgeSettings.js';
import { skillRegistry } from '~/bridge/skillRegistry.js';
import { writeSkillDecisions } from '~/bridge/skillReview.js';

/**
 * The window where the GM allows or blocks each version of a plugin skill that can run commands or tools on this
 * computer. An ApplicationV2 that mounts the SkillReview Svelte component into its content. It has no fixed `id`:
 * the settings window builds a new instance on every click of its menu button.
 * @extends {foundry.applications.api.ApplicationV2}
 */
export default class SkillReviewApp extends foundry.applications.api.ApplicationV2 {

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
      classes: ['wiretap-skill-review'],
      window: {
         title: 'WIRETAP.SkillReview.Title',
         icon: 'fa-solid fa-shield-halved',
         resizable: true,
      },
      position: {
         width: 640,
         height: 'auto',
      },
   };

   /**
    * Build the props handed verbatim to _replaceHTML: the client's skill registry and the decision setting's reader
    * and writer.
    * @param {object} context - The render context (unused).
    * @param {object} options - The render options bag.
    * @returns {Promise<object>} The props for the Svelte component: `skills`, `read` and `write`.
    */
   async _renderHTML(context, options) {
      return {
         skills: skillRegistry,
         read: () => readBridgeSettings().skillDecisions,
         write: writeSkillDecisions,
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
         this.#mount = mount(SkillReview, {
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

/**
 * Open a new review window.
 * @returns {Promise<SkillReviewApp>} The rendered window.
 */
export function openSkillReview() {
   return new SkillReviewApp().render({ force: true });
}
