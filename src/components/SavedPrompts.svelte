<script>
   import { untrack } from 'svelte';

   /**
    * @typedef {object} SavedPromptsProps
    * @property {string[]} prompts - The stored prompts the draft starts from.
    * @property {(list: string[]) => Promise<void>} save - Stores the list and closes the window.
    */

   /** @type {SavedPromptsProps} The window's collaborators. */
   let { prompts, save } = $props();

   /**
    * The id the next draft row gets; rows are keyed by id so a reorder keeps each text box with its text.
    * @type {number}
    */
   let nextId = 0;

   /** @type {{ id: number, text: string }[]} The draft rows; the stored prompts change only on Save. */
   let draft = $state(untrack(() => prompts).map((text) => ({
      id: nextId++,
      text,
   })));

   /**
    * Add an empty row at the end.
    * @returns {void}
    */
   function add() {
      draft.push({
         id: nextId++,
         text: '',
      });
   }

   /**
    * Move a row by one place.
    * @param {number} index - The row's index.
    * @param {number} step - -1 to move up, 1 to move down.
    * @returns {void}
    */
   function move(index, step) {
      /** @type {{ id: number, text: string }} The row that moves. */
      const [row] = draft.splice(index, 1);
      draft.splice(index + step, 0, row);
   }

   /**
    * Remove a row.
    * @param {number} index - The row's index.
    * @returns {void}
    */
   function remove(index) {
      draft.splice(index, 1);
   }

   /**
    * Store the draft without its blank rows.
    * @returns {Promise<void>} Resolves once the prompts are stored and the window is closed.
    */
   function saveDraft() {
      return save(draft.map((row) => row.text).filter((text) => text.trim() !== ''));
   }
</script>

<section class="wiretap-saved-prompts">
   <div class="wiretap-saved-prompts__list">
      {#if draft.length === 0}
         <p class="wiretap-saved-prompts__empty">{game.i18n.localize('WIRETAP.SavedPrompts.Empty')}</p>
      {/if}
      {#each draft as row, index (row.id)}
         <div class="wiretap-saved-prompts__row">
            <textarea
               class="wiretap-saved-prompts__text"
               aria-label={game.i18n.localize('WIRETAP.SavedPrompts.Text')}
               rows="3"
               bind:value={row.text}
            ></textarea>
            <div class="wiretap-saved-prompts__buttons">
               <button
                  type="button"
                  class="wiretap-saved-prompts__icon"
                  title={game.i18n.localize('WIRETAP.SavedPrompts.MoveUp')}
                  aria-label={game.i18n.localize('WIRETAP.SavedPrompts.MoveUp')}
                  disabled={index === 0}
                  onclick={() => move(index, -1)}
               >
                  <i
                     class="fa-solid fa-arrow-up"
                     aria-hidden="true"
                  ></i>
               </button>
               <button
                  type="button"
                  class="wiretap-saved-prompts__icon"
                  title={game.i18n.localize('WIRETAP.SavedPrompts.MoveDown')}
                  aria-label={game.i18n.localize('WIRETAP.SavedPrompts.MoveDown')}
                  disabled={index === draft.length - 1}
                  onclick={() => move(index, 1)}
               >
                  <i
                     class="fa-solid fa-arrow-down"
                     aria-hidden="true"
                  ></i>
               </button>
               <button
                  type="button"
                  class="wiretap-saved-prompts__icon"
                  title={game.i18n.localize('WIRETAP.SavedPrompts.Remove')}
                  aria-label={game.i18n.localize('WIRETAP.SavedPrompts.Remove')}
                  onclick={() => remove(index)}
               >
                  <i
                     class="fa-solid fa-trash"
                     aria-hidden="true"
                  ></i>
               </button>
            </div>
         </div>
      {/each}
   </div>
   <footer class="wiretap-saved-prompts__footer">
      <button
         type="button"
         onclick={add}
      >
         {game.i18n.localize('WIRETAP.SavedPrompts.Add')}
      </button>
      <button
         type="button"
         onclick={saveDraft}
      >
         {game.i18n.localize('WIRETAP.SavedPrompts.Save')}
      </button>
   </footer>
</section>

<style lang="scss">
   .wiretap-saved-prompts {
      display: flex;
      flex-direction: column;
      gap: $wiretap-padding;
      height: 100%;
      padding: $wiretap-padding;

      &__list {
         display: flex;
         flex: 1;
         flex-direction: column;
         gap: $wiretap-padding;
         overflow: auto;
      }

      &__empty {
         margin: 0;
         opacity: 0.7;
      }

      &__row {
         display: flex;
         align-items: flex-start;
         gap: 4px;
      }

      &__text {
         flex: 1;
         resize: vertical;
      }

      &__buttons {
         display: flex;
         flex-direction: column;
         gap: 4px;
      }

      &__icon {
         width: 24px;
         height: 24px;
         display: inline-flex;
         align-items: center;
         justify-content: center;
         border: 1px solid $wiretap-accent;

         &:disabled {
            opacity: 0.4;
         }
      }

      &__footer {
         display: flex;
         justify-content: flex-end;
         gap: $wiretap-padding;
      }
   }
</style>
