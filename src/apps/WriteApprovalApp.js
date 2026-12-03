import { mount, unmount } from 'svelte';
import WriteApproval from '~/components/WriteApproval.svelte';

/**
 * The window that asks the GM to approve an agent's write. An ApplicationV2 that mounts the WriteApproval Svelte
 * component into its content. It has no fixed `id`, so several can exist; the approval queue shows one at a time.
 * Its height follows its content, and the component scrolls its body past a maximum height.
 * @extends {foundry.applications.api.ApplicationV2}
 */
export default class WriteApprovalApp extends foundry.applications.api.ApplicationV2 {

   /**
    * Handle returned by Svelte's mount(), retained so _onClose can unmount the component.
    * @type {object}
    */
   #mount = {};

   /**
    * The approval the window asks about.
    * @type {import('~/bridge/approvals/callApproval.js').ApprovalRequest}
    */
   #request;

   /**
    * Reports the GM's answer to the approval queue.
    * @type {(answer: 'once' | 'turn' | 'deny', cause?: 'closed') => void}
    */
   #onAnswer;

   /**
    * Whether an answer was already reported; the queue hears at most one answer from a window.
    * @type {boolean}
    */
   #answered = false;

   /**
    * Application options merged across the ApplicationV2 chain.
    * @type {object}
    */
   static DEFAULT_OPTIONS = {
      classes: ['wiretap-write-approval'],
      window: {
         title: 'WIRETAP.WriteApproval.Title',
         icon: 'fa-solid fa-user-shield',
         resizable: true,
      },
      position: {
         width: 560,
         height: 'auto',
      },
   };

   /**
    * Build a window for one approval.
    * @param {object} options - The window's inputs.
    * @param {import('~/bridge/approvals/callApproval.js').ApprovalRequest} options.request - The approval to ask
    * about.
    * @param {(answer: 'once' | 'turn' | 'deny', cause?: 'closed') => void} options.onAnswer - Called once with the
    * GM's answer; a window closed without a button reports `('deny', 'closed')`.
    */
   constructor({ request, onAnswer, ...options }) {
      super(options);
      this.#request = request;
      this.#onAnswer = onAnswer;
   }

   /**
    * Build the props handed verbatim to _replaceHTML.
    * @param {object} context - The render context (unused).
    * @param {object} options - The render options bag.
    * @returns {Promise<object>} The props for the Svelte component: `request` and `onanswer`.
    */
   async _renderHTML(context, options) {
      return {
         request: this.#request,
         onanswer: (answer) => this.#answer(answer),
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
         this.#mount = mount(WriteApproval, {
            target: content,
            props: result,
         });
      }
   }

   /**
    * Report a button's answer, then close the window.
    * @param {'once' | 'turn' | 'deny'} answer - The button the GM clicked.
    * @returns {void}
    */
   #answer(answer) {
      if (this.#answered) {
         return;
      }
      this.#answered = true;
      this.#onAnswer(answer);
      void this.close();
   }

   /**
    * Close the window for the queue, which already settled the request, without reporting an answer.
    * @returns {Promise<void>} Resolves once the window is closed.
    */
   async closeWithoutAnswer() {
      this.#answered = true;
      await this.close();
   }

   /**
    * Report a deny when the GM closed the window without a button, and tear down the mounted component.
    * @param {object} options - The close options bag.
    * @returns {void}
    */
   _onClose(options) {
      super._onClose(options);
      if (!this.#answered) {
         this.#answered = true;
         this.#onAnswer('deny', 'closed');
      }
      unmount(this.#mount, { outro: true });
   }
}

/**
 * Show a new approval window.
 * @param {import('~/bridge/approvals/callApproval.js').ApprovalRequest} request - The approval to ask about.
 * @param {(answer: 'once' | 'turn' | 'deny', cause?: 'closed') => void} onAnswer - Called once with the GM's answer.
 * @returns {{ close: () => void }} A handle whose `close` closes the window without answering.
 */
export function openWriteApproval(request, onAnswer) {
   const app = new WriteApprovalApp({
      request,
      onAnswer,
   });
   const rendered = app.render({ force: true });
   return {
      close() {
         void rendered.then(() => app.closeWithoutAnswer());
      },
   };
}
