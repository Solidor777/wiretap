<script>
   import { escapeHidden } from '$shared/logText.js';

   /**
    * @typedef {object} WriteApprovalProps
    * @property {import('~/bridge/approvals/callApproval.js').ApprovalRequest} request - The approval the window asks
    * about.
    * @property {(answer: 'once' | 'turn' | 'deny') => void} onanswer - Called with the button the GM clicked.
    */

   /** @type {WriteApprovalProps} The window's inputs. */
   let { request, onanswer } = $props();

   /**
    * The lang key of each area.
    * @type {Readonly<Record<string, string>>}
    */
   const AREA_KEYS = Object.freeze({
      world: 'WIRETAP.WriteApproval.Areas.World',
      maps: 'WIRETAP.WriteApproval.Areas.Maps',
      compendiums: 'WIRETAP.WriteApproval.Areas.Compendiums',
   });

   /**
    * The lang key of each action.
    * @type {Readonly<Record<string, string>>}
    */
   const ACTION_KEYS = Object.freeze({
      change: 'WIRETAP.WriteApproval.Actions.Change',
      delete: 'WIRETAP.WriteApproval.Actions.Delete',
   });
</script>

<section class="wiretap-approval">
   <div class="wiretap-approval__body">
      {#if request.detail !== undefined}
         <p class="wiretap-approval__detail">{escapeHidden(request.detail)}</p>
      {/if}
      <h3 class="wiretap-approval__heading">{game.i18n.localize('WIRETAP.WriteApproval.Reason')}</h3>
      {#if request.reason}
         <p class="wiretap-approval__reason">{escapeHidden(request.reason)}</p>
      {:else}
         <p class="wiretap-approval__reason">{game.i18n.localize('WIRETAP.WriteApproval.NoReason')}</p>
      {/if}
      <ul class="wiretap-approval__rows">
         {#each request.rows as row (`${row.area}.${row.action}`)}
            <li
               class="wiretap-approval__row"
               data-row="{row.area}.{row.action}"
            >
               <div class="wiretap-approval__head">
                  <strong>{game.i18n.localize(AREA_KEYS[row.area])}</strong>
                  <span>{game.i18n.localize(ACTION_KEYS[row.action])}</span>
                  <span class="wiretap-approval__count">{row.count}</span>
                  <span>{row.types.join(', ')}</span>
               </div>
               <p class="wiretap-approval__names">
                  {row.names.join(', ')}
                  {#if row.more > 0}
                     {game.i18n.format('WIRETAP.WriteApproval.More', { count: row.more })}
                  {/if}
               </p>
               {#if row.containers.length > 0}
                  <p class="wiretap-approval__containers">
                     {game.i18n.format('WIRETAP.WriteApproval.In', { names: row.containers.join(', ') })}
                  </p>
               {/if}
            </li>
         {/each}
      </ul>
   </div>
   <div class="wiretap-approval__buttons">
      <button
         type="button"
         onclick={() => onanswer('once')}
      >
         {game.i18n.localize('WIRETAP.WriteApproval.ApproveOnce')}
      </button>
      <button
         type="button"
         onclick={() => onanswer('turn')}
      >
         {game.i18n.localize('WIRETAP.WriteApproval.ApproveTurn')}
      </button>
      <button
         type="button"
         onclick={() => onanswer('deny')}
      >
         {game.i18n.localize('WIRETAP.WriteApproval.Deny')}
      </button>
   </div>
   <p class="wiretap-approval__hint">{game.i18n.localize('WIRETAP.WriteApproval.TurnHint')}</p>
</section>

<style lang="scss">
   .wiretap-approval {
      display: flex;
      flex-direction: column;
      gap: $wiretap-padding;
      padding: $wiretap-padding;

      // The body scrolls past a maximum height; the buttons stay below it.
      &__body {
         display: flex;
         flex-direction: column;
         gap: $wiretap-padding;
         max-height: 75vh;
         overflow-y: auto;
      }

      &__heading,
      &__detail,
      &__reason,
      &__names,
      &__containers,
      &__hint {
         margin: 0;
      }

      // The detail has no length limit: it scrolls inside a box of fixed maximum height, so the rows, the reason and
      // the buttons stay in view.
      &__detail {
         max-height: 200px;
         overflow-y: auto;
      }

      // The detail, reason and names are agent text: keep its line breaks and break long words.
      &__detail,
      &__reason,
      &__names,
      &__containers {
         white-space: pre-wrap;
         overflow-wrap: anywhere;
      }

      &__rows {
         display: flex;
         flex-direction: column;
         gap: $wiretap-padding;
         margin: 0;
         padding: 0;
         list-style: none;
      }

      &__row {
         display: flex;
         flex-direction: column;
         gap: 4px;
         padding: $wiretap-padding;
         border: 1px solid $wiretap-accent;
      }

      &__head {
         display: flex;
         flex-wrap: wrap;
         align-items: baseline;
         gap: $wiretap-padding;
      }

      &__buttons {
         display: flex;
         gap: 4px;
      }
   }
</style>
