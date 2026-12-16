import { savedPrompts } from '~/components/savedPrompts.svelte.js';

/**
 * Register the hidden client setting that stores the saved prompts and seed the reactive list from it, now and on
 * every change. Client scope because the prompts belong to this GM's browser. Must run during `init`.
 * @returns {void}
 */
export function registerSavedPromptsSetting() {
   game.settings.register('wiretap', 'savedPrompts', {
      scope: 'client',
      config: false,
      type: Array,
      default: [],
      onChange: (list) => {
         savedPrompts.list = list;
      },
   });

   // Seed the list from the stored value (covers prompts saved in an earlier session).
   savedPrompts.list = game.settings.get('wiretap', 'savedPrompts');
}
