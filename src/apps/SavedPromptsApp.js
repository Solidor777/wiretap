import { mount, unmount } from 'svelte';
import SavedPrompts from '~/components/SavedPrompts.svelte';

/**
 * The window where the GM edits the saved prompts. An ApplicationV2 that mounts the SavedPrompts Svelte component
 * into its content.
 * @extends {foundry.applications.api.ApplicationV2}
 */
export default class SavedPromptsApp extends foundry.applications.api.ApplicationV2 {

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
      id: 'wiretap-saved-prompts',
      classes: ['wiretap-saved-prompts'],
      window: {
         title: 'WIRETAP.SavedPrompts.Title',
         icon: 'fa-solid fa-pen-to-square',
         resizable: true,
      },
      position: {
         width: 560,
         height: 480,
      },
   };

   /**
    * Build the props handed verbatim to _replaceHTML: the stored prompts and the save function.
    * @param {object} context - The render context (unused).
    * @param {object} options - The render options bag.
    * @returns {Promise<object>} The props for the Svelte component: `prompts` and `save`.
    */
   async _renderHTML(context, options) {
      return {
         prompts: game.settings.get('wiretap', 'savedPrompts'),
         save: (list) => this.#save(list),
      };
   }

   /**
    * Store the prompts and close the window.
    * @param {string[]} list - The prompts to store.
    * @returns {Promise<void>} Resolves once the list is stored and the window is closed.
    */
   async #save(list) {
      await game.settings.set('wiretap', 'savedPrompts', list);
      await this.close();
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
         this.#mount = mount(SavedPrompts, {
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
 * Open the saved prompts window. While one is open, a forced render shows it again, maximized if it was minimized,
 * and brings it to the front. Only the first render mounts the component, so the draft is kept and a second window
 * never opens, which means a Save can never overwrite the edits of another window.
 * @returns {Promise<SavedPromptsApp>} The open window.
 */
export async function openSavedPrompts() {
   /** @type {SavedPromptsApp} The open window, found by its fixed application id, or a new one. */
   const app = foundry.applications.instances.get(SavedPromptsApp.DEFAULT_OPTIONS.id) ?? new SavedPromptsApp();
   return app.render({ force: true });
}
