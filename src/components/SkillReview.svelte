<script>
   import { untrack } from 'svelte';
   import { powerReasonText, reviewRows } from '~/bridge/skillReview.js';

   /**
    * @typedef {import('~/bridge/skillReview.js').ReviewRow} ReviewRow
    */

   /**
    * @typedef {import('$shared/bridgeSettings.js').SkillDecision} SkillDecision
    */

   /**
    * @typedef {object} SkillReviewProps
    * @property {import('~/bridge/skillRegistry.js').SkillRegistry} skills - The registry whose skills are reviewed.
    * @property {import('~/bridge/skillReview.js').DecisionStore} store - The stored decisions, shared by every
    * window of this client.
    */

   /** @type {SkillReviewProps} The window's collaborators. */
   let { skills, store } = $props();

   /**
    * The lang key of each row state.
    * @type {Readonly<Record<ReviewRow['state'], string>>}
    */
   const STATE_KEYS = Object.freeze({
      review: 'WIRETAP.SkillReview.State.Review',
      changed: 'WIRETAP.SkillReview.State.Changed',
      allowed: 'WIRETAP.SkillReview.State.Allowed',
      blocked: 'WIRETAP.SkillReview.State.Blocked',
   });

   // The props are fixed for the window's life, so each state is seeded once from them.
   /** @type {import('$shared/skills.js').SkillEntry[]} The registered skills, refreshed on every registration. */
   let entries = $state(untrack(() => skills.skills()));

   /** @type {SkillDecision[]} The stored decisions, read again on every change of the setting. */
   let decisions = $state(untrack(() => store.read()));

   /** @type {boolean} Whether a decision write is running; both buttons of every row are disabled meanwhile. */
   let writing = $state(false);

   /** @type {ReviewRow[]} The risky plugin skills with their states. */
   const rows = $derived(reviewRows(entries, decisions));

   // Refresh the skills when one registers while the window is open; the returned unsubscribe runs on unmount.
   $effect(() => skills.subscribe(() => {
      entries = skills.skills();
   }));

   // Show a decision stored by another window or GM; the returned unsubscribe runs on unmount.
   $effect(() => store.subscribe(() => {
      decisions = store.read();
   }));

   /**
    * Store the GM's choice for one skill's exact version. The store queues the write behind every write of this client
    * and builds it from the decisions stored when it starts, so no other decision is lost. A landed write fires the
    * Setting hook the store subscription listens to, which shows the new decisions; a failed write changes no stored
    * decision, so the rows keep their states, and it is shown to the GM as an error notification.
    * @param {ReviewRow} row - The row whose button was clicked.
    * @param {'allow' | 'block'} choice - The button the GM clicked.
    * @returns {Promise<void>} Resolves once the write has landed or failed.
    */
   async function decide(row, choice) {
      writing = true;
      try {
         await store.decide(row.name, row.sha256, choice);
      } catch {
         ui.notifications.error(game.i18n.localize('WIRETAP.SkillReview.WriteFailed'));
      } finally {
         writing = false;
      }
   }
</script>

<section class="wiretap-review">
   <p class="wiretap-review__intro">{game.i18n.localize('WIRETAP.SkillReview.Intro')}</p>
   {#if rows.length === 0}
      <p class="wiretap-review__empty">{game.i18n.localize('WIRETAP.SkillReview.Empty')}</p>
   {:else}
      <ul class="wiretap-review__list">
         {#each rows as row (row.name)}
            <li
               class="wiretap-review__skill"
               data-skill={row.name}
            >
               <div class="wiretap-review__head">
                  <strong class="wiretap-review__name">{row.name}</strong>
                  <span class="wiretap-review__module">
                     {game.i18n.format('WIRETAP.SkillReview.Module', { module: row.moduleId })}
                  </span>
                  <span class="wiretap-review__state">{game.i18n.localize(STATE_KEYS[row.state])}</span>
               </div>
               <ul class="wiretap-review__powers">
                  {#each row.powers as power, index (index)}
                     <li class="wiretap-review__power">
                        <span>{powerReasonText(power, (key) => game.i18n.localize(key))}</span>
                        {#if power.snippet !== ''}
                           <code class="wiretap-review__snippet">{power.snippet}</code>
                        {/if}
                     </li>
                  {/each}
               </ul>
               <div class="wiretap-review__buttons">
                  <button
                     type="button"
                     disabled={writing || row.state === 'allowed'}
                     onclick={() => decide(row, 'allow')}
                  >
                     {game.i18n.localize('WIRETAP.SkillReview.Allow')}
                  </button>
                  <button
                     type="button"
                     disabled={writing || row.state === 'blocked'}
                     onclick={() => decide(row, 'block')}
                  >
                     {game.i18n.localize('WIRETAP.SkillReview.Block')}
                  </button>
               </div>
            </li>
         {/each}
      </ul>
   {/if}
</section>

<style lang="scss">
   .wiretap-review {
      display: flex;
      flex-direction: column;
      gap: $wiretap-padding;
      padding: $wiretap-padding;

      &__list,
      &__powers {
         margin: 0;
         padding: 0;
         list-style: none;
      }

      &__list {
         display: flex;
         flex-direction: column;
         gap: $wiretap-padding;
      }

      &__skill {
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

      &__state {
         margin-left: auto;
      }

      &__power {
         display: flex;
         flex-direction: column;
         gap: 2px;
      }

      &__snippet {
         white-space: pre-wrap;
         overflow-wrap: anywhere;
      }

      &__buttons {
         display: flex;
         gap: 4px;
      }
   }
</style>
