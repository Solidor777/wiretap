import { openSkillReview } from '~/apps/SkillReviewApp.js';
import { readBridgeSettings } from '~/bridge/bridgeSettings.js';
import { skillRegistry } from '~/bridge/skillRegistry.js';
import { countNeedingReview, reviewRows } from '~/bridge/skillReview.js';

/**
 * Tell the GM how many plugin skills that can run commands wait for a choice, with a notice that opens the review
 * window when clicked. It first waits for every tracked registration, so every `registerSkill` started in the
 * `wiretap.registerTools` hook has finished. The notice is permanent so it waits for the GM; Foundry's own listener
 * removes it on the click that opens the window.
 * @param {object} [options] - The collaborators; the defaults are the client's own.
 * @param {import('~/bridge/skillRegistry.js').SkillRegistry} [options.skills] - The skill registry.
 * @param {() => import('$shared/bridgeSettings.js').SkillDecision[]} [options.read] - Reads the stored decisions.
 * @param {() => unknown} [options.open] - Opens the review window.
 * @returns {Promise<number>} The count announced; 0 when nothing was shown.
 */
export async function noticeSkillReview({
   skills = skillRegistry,
   read = () => readBridgeSettings().skillDecisions,
   open = openSkillReview,
} = {}) {
   await skills.settled();
   /** @type {number} The number of skills with no decision or one for another version. */
   const count = countNeedingReview(reviewRows(skills.skills(), read()));
   if (count === 0) {
      return 0;
   }
   /** @type {string} The notice text's lang key. */
   const key = count === 1 ? 'WIRETAP.SkillReview.NoticeOne' : 'WIRETAP.SkillReview.Notice';
   /** @type {{ id: number }} The notification Foundry shows as `li.notification[data-id]`. */
   const notification = ui.notifications.info(key, {
      format: { count: String(count) },
      permanent: true,
   });
   /** @type {HTMLElement} The list Foundry shows its notifications in. */
   const list = document.getElementById('notifications');
   /**
    * Open the review window when a click lands inside this notice, then stop listening.
    * @param {MouseEvent} event - A click anywhere in the notification list.
    * @returns {void}
    */
   const onClick = (event) => {
      /** @type {HTMLElement | null} The notification the click landed in. */
      const item = event.target.closest('li.notification');
      if (item?.dataset.id !== String(notification.id)) {
         return;
      }
      list.removeEventListener('click', onClick);
      open();
   };
   list.addEventListener('click', onClick);
   return count;
}
