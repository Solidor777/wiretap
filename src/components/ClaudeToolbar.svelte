<script>
   import { connection } from '~/bridge/TerminalConnection.svelte.js';
   import { terminalController } from '~/components/terminalController.js';
   import { savedPrompts, promptLabel } from '~/components/savedPrompts.svelte.js';
   import { openSavedPrompts } from '~/apps/SavedPromptsApp.js';

   /**
    * Send Esc to Claude, which stops what it is doing.
    * @returns {void}
    */
   function stop() {
      connection.sendInput('\x1b');
   }

   /**
    * Type /compact and Enter in one write.
    * @returns {void}
    */
   function compact() {
      connection.sendInput('/compact\r');
   }

   /**
    * Ask the GM to confirm, then type /clear and Enter in one write. Nothing is sent on no or a closed dialog, or when
    * a request from Claude is open once the GM confirms: the Enter would accept its highlighted choice.
    * @returns {Promise<void>} Resolves once the dialog is answered.
    */
   async function newSession() {
      /** @type {boolean | null} True when the GM confirmed. */
      const confirmed = await foundry.applications.api.DialogV2.confirm({
         window: { title: game.i18n.localize('WIRETAP.Claude.NewSession') },
         content: `<p>${game.i18n.localize('WIRETAP.Claude.NewSessionConfirm')}</p>`,
      });
      if (confirmed === true && connection.requests.length === 0) {
         connection.sendInput('/clear\r');
      }
   }

   /**
    * Paste the picked prompt into Claude's input box and set the list back to its label, so the same prompt can be
    * picked again.
    * @param {Event & { currentTarget: HTMLSelectElement }} event - The change event of the list.
    * @returns {void}
    */
   function pick(event) {
      /** @type {HTMLSelectElement} The prompt list. */
      const select = event.currentTarget;
      /** @type {string} The picked prompt. */
      const text = savedPrompts.list[Number(select.value)];
      select.value = '';
      terminalController.paste(text);
   }
</script>

<div class="wiretap__claude-toolbar">
   <button
      type="button"
      class="wiretap__action"
      onclick={stop}
   >
      {game.i18n.localize('WIRETAP.Claude.Stop')}
   </button>
   <button
      type="button"
      class="wiretap__action"
      disabled={connection.requests.length > 0}
      onclick={compact}
   >
      {game.i18n.localize('WIRETAP.Claude.Compact')}
   </button>
   <button
      type="button"
      class="wiretap__action"
      disabled={connection.requests.length > 0}
      onclick={newSession}
   >
      {game.i18n.localize('WIRETAP.Claude.NewSession')}
   </button>
   <select
      class="wiretap__prompts"
      disabled={savedPrompts.list.length === 0}
      onchange={pick}
   >
      <option
         value=""
         selected
         disabled
      >
         {game.i18n.localize('WIRETAP.Claude.SavedPrompts')}
      </option>
      {#each savedPrompts.list as text, index}
         <option value={String(index)}>{promptLabel(text)}</option>
      {/each}
   </select>
   <button
      type="button"
      class="wiretap__tool"
      title={game.i18n.localize('WIRETAP.Claude.EditPrompts')}
      aria-label={game.i18n.localize('WIRETAP.Claude.EditPrompts')}
      onclick={() => openSavedPrompts()}
   >
      <i
         class="fa-solid fa-pen-to-square"
         aria-hidden="true"
      ></i>
   </button>
</div>

<style lang="scss">
   .wiretap {
      &__claude-toolbar {
         display: flex;
         flex-wrap: wrap;
         align-items: center;
         gap: 4px;
         padding: 4px $wiretap-padding;
      }

      &__action {
         flex: 0 0 auto;
         width: auto;
         height: 24px;
         padding: 0 $wiretap-padding;
         border: 1px solid $wiretap-accent;
      }

      &__tool {
         flex: 0 0 auto;
         width: 24px;
         height: 24px;
         display: inline-flex;
         align-items: center;
         justify-content: center;
         border: 1px solid $wiretap-accent;
      }

      &__prompts {
         flex: 1 1 120px;
         min-width: 0;
         height: 24px;
      }
   }
</style>
