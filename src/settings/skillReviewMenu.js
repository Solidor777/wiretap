import SkillReviewApp from '~/apps/SkillReviewApp.js';

/**
 * The key of the settings menu that opens the skill review window.
 * @type {string}
 */
export const SKILL_REVIEW_MENU = 'skillReview';

/**
 * Register the GM-only settings menu whose button opens the skill review window. Must run during `init`.
 * @returns {void}
 */
export function registerSkillReviewMenu() {
   game.settings.registerMenu('wiretap', SKILL_REVIEW_MENU, {
      name: 'WIRETAP.SkillReview.Menu.Name',
      label: 'WIRETAP.SkillReview.Menu.Label',
      hint: 'WIRETAP.SkillReview.Menu.Hint',
      icon: 'fa-solid fa-shield-halved',
      type: SkillReviewApp,
      restricted: true,
   });
}
