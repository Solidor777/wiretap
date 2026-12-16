<script>
   import { connection } from '~/bridge/TerminalConnection.svelte.js';
   import { escapeHidden } from '$shared/logText.js';

   /**
    * The picks made on one request: the request id and, per question, the picked option indexes.
    * @type {{ id: string | null, picks: number[][] }}
    */
   let chosen = $state.raw({
      id: null,
      picks: [],
   });

   /** @type {import('$shared/protocol.js').ClaudeRequest | undefined} The oldest open request, shown by the panel. */
   const request = $derived(connection.requests[0]);

   /** @type {number[][]} The picks on the shown request; empty until something is picked on it. */
   const picks = $derived(request && chosen.id === request.id ? chosen.picks : []);

   /** @type {boolean} Whether every question of the shown request has a pick. */
   const ready = $derived(
      request?.kind === 'question' && request.questions.every((_, index) => (picks[index]?.length ?? 0) > 0),
   );

   /** @type {boolean} Whether the shown request is one question with one answer, which a click on an option sends. */
   const single = $derived(
      request?.kind === 'question' && request.questions.length === 1 && !request.questions[0].multiSelect,
   );

   /**
    * Show a tool input value: a string as it is, any other value as indented JSON.
    * @param {unknown} value - One value of the tool input.
    * @returns {string} The text to show, with hidden characters escaped.
    */
   function inputText(value) {
      return escapeHidden(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
   }

   /**
    * Whether a click is the second or later of a multi-click. Such a click would land on the next queued request,
    * which the GM has not read.
    * @param {MouseEvent} event - The click event.
    * @returns {boolean} True for a repeated click.
    */
   function repeated(event) {
      return event.detail > 1;
   }

   /**
    * Answer a permission request.
    * @param {MouseEvent} event - The click event.
    * @param {boolean} allow - True to allow the tool call, false to deny it.
    * @returns {void}
    */
   function decide(event, allow) {
      if (repeated(event)) {
         return;
      }
      connection.answer({
         id: request.id,
         allow,
      });
   }

   /**
    * Pick an option of a question: a radio replaces the pick, a checkbox toggles it.
    * @param {number} questionIndex - The position of the question in the request.
    * @param {number} optionIndex - The position of the option in the question.
    * @param {boolean} multiSelect - Whether the question allows several picks.
    * @returns {void}
    */
   function pick(questionIndex, optionIndex, multiSelect) {
      /** @type {number[][]} A copy of the picks, one entry per question. */
      const next = request.questions.map((_, index) => [...(picks[index] ?? [])]);
      if (!multiSelect) {
         next[questionIndex] = [optionIndex];
      } else if (next[questionIndex].includes(optionIndex)) {
         next[questionIndex] = next[questionIndex].filter((index) => index !== optionIndex);
      } else {
         next[questionIndex].push(optionIndex);
      }
      chosen = {
         id: request.id,
         picks: next,
      };
   }

   /**
    * Answer a one-question, one-answer request with the clicked option.
    * @param {MouseEvent} event - The click event.
    * @param {number} optionIndex - The clicked option.
    * @returns {void}
    */
   function answerOption(event, optionIndex) {
      if (repeated(event)) {
         return;
      }
      connection.answer({
         id: request.id,
         picks: [[optionIndex]],
      });
   }

   /**
    * Answer a question request with the picks made.
    * @param {MouseEvent} event - The click event.
    * @returns {void}
    */
   function submit(event) {
      if (repeated(event)) {
         return;
      }
      connection.answer({
         id: request.id,
         picks: picks.map((indexes) => [...indexes].sort((a, b) => a - b)),
      });
   }
</script>

{#if request}
   <section class="wiretap__panel">
      {#key request.id}
         <div class="wiretap__panel-body">
            {#if request.kind === 'permission'}
               <h3 class="wiretap__panel-title">
                  {game.i18n.localize('WIRETAP.Claude.Permission')}
                  <strong>{escapeHidden(request.toolName)}</strong>
               </h3>
               <dl class="wiretap__input">
                  {#each Object.entries(request.input) as [key, value]}
                     <dt>{escapeHidden(key)}</dt>
                     <dd><pre>{inputText(value)}</pre></dd>
                  {/each}
               </dl>
            {:else}
               <h3 class="wiretap__panel-title">{game.i18n.localize('WIRETAP.Claude.Question')}</h3>
               {#each request.questions as asked, questionIndex}
                  <fieldset class="wiretap__question">
                     <legend>{escapeHidden(asked.question)}</legend>
                     {#each asked.options as option, optionIndex}
                        {#if single}
                           <button
                              type="button"
                              class="wiretap__option"
                              onclick={(event) => answerOption(event, optionIndex)}
                           >
                              <span>{escapeHidden(option.label)}</span>
                              {#if option.description !== ''}
                                 <small>{escapeHidden(option.description)}</small>
                              {/if}
                           </button>
                        {:else}
                           <label class="wiretap__option wiretap__option--choice">
                              <input
                                 type={asked.multiSelect ? 'checkbox' : 'radio'}
                                 name={`wiretap-question-${questionIndex}`}
                                 checked={picks[questionIndex]?.includes(optionIndex) ?? false}
                                 onchange={() => pick(questionIndex, optionIndex, asked.multiSelect)}
                              />
                              <span class="wiretap__option-text">
                                 <span>{escapeHidden(option.label)}</span>
                                 {#if option.description !== ''}
                                    <small>{escapeHidden(option.description)}</small>
                                 {/if}
                              </span>
                           </label>
                        {/if}
                     {/each}
                  </fieldset>
               {/each}
            {/if}
         </div>
         <div class="wiretap__panel-actions">
            {#if request.kind === 'permission'}
               <button
                  type="button"
                  class="wiretap__action"
                  onclick={(event) => decide(event, true)}
               >
                  {game.i18n.localize('WIRETAP.Claude.Allow')}
               </button>
               <button
                  type="button"
                  class="wiretap__action"
                  onclick={(event) => decide(event, false)}
               >
                  {game.i18n.localize('WIRETAP.Claude.Deny')}
               </button>
            {:else if !single}
               <button
                  type="button"
                  class="wiretap__action"
                  disabled={!ready}
                  onclick={submit}
               >
                  {game.i18n.localize('WIRETAP.Claude.Submit')}
               </button>
            {/if}
         </div>
      {/key}
   </section>
{/if}

<style lang="scss">
   .wiretap {
      &__panel {
         display: flex;
         flex-direction: column;
         flex: 0 1 auto;
         max-height: 40%;
         padding: 4px $wiretap-padding;
         border-top: 1px solid $wiretap-accent;
      }

      &__panel-body {
         flex: 1 1 auto;
         min-height: 0;
         overflow: auto;
      }

      // Foundry draws headings in a large display font, which takes the narrow tab's height from the terminal.
      &__panel-title {
         margin: 0;
         font: inherit;
         font-weight: bold;
      }

      &__input {
         margin: 0;

         pre {
            margin: 0;
            white-space: pre-wrap;
            overflow-wrap: anywhere;
         }
      }

      &__question {
         margin: 0;
         padding: 0;
         border: none;
      }

      &__option {
         display: flex;
         flex-direction: column;
         align-items: flex-start;
         width: auto;
         height: auto;
         margin-bottom: 4px;
         text-align: left;
      }

      // A radio or checkbox stands beside its label; the description sits under the label.
      &__option--choice {
         flex-direction: row;
         align-items: flex-start;
         gap: 4px;
      }

      &__option-text {
         display: flex;
         flex-direction: column;
      }

      &__panel-actions {
         flex: 0 0 auto;
         display: flex;
         gap: 4px;
         padding-top: 4px;
      }

      &__action {
         flex: 0 0 auto;
         width: auto;
         height: 24px;
         padding: 0 $wiretap-padding;
         border: 1px solid $wiretap-accent;
      }
   }
</style>
