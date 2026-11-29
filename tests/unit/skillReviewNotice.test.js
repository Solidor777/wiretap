import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { inspectSkill } from '$shared/skills.js';
import { createSkillRegistry } from '~/bridge/skillRegistry.js';
import { noticeSkillReview } from '~/bridge/skillReviewNotice.js';
import { skillEntry } from './scriptFixtures.js';

// The real window class extends a Foundry global at import time, which the unit environment does not provide.
vi.mock('~/apps/SkillReviewApp.js', () => ({
   default: class {},
   openSkillReview: vi.fn(),
}));

/**
 * Build a plugin skill of module `my-mod` whose frontmatter pre-approves a tool, so it holds one power.
 * @param {string} name - The skill name inside the module.
 * @param {string} [tools] - The `allowed-tools` value.
 * @returns {{ moduleId: string, name: string, files: { path: string, text: string }[] }} The skill entry.
 */
function risky(name, tools = 'Read') {
   return skillEntry({
      name: `my-mod__${name}`,
      files: [
         {
            path: 'SKILL.md',
            text: `---\nname: ${name}\ndescription: d\nallowed-tools: ${tools}\n---\nB\n`,
         },
      ],
   });
}

/**
 * Read the version hash of a skill entry.
 * @param {{ files: { path: string, text: string }[] }} entry - The skill entry.
 * @returns {string} The SHA-256 of its files.
 */
function sha(entry) {
   return inspectSkill(entry.files).sha256;
}

/**
 * Build a registry holding the given plugin skills.
 * @param {object[]} entries - The plugin skill entries to register.
 * @returns {object} A new registry holding the entries.
 */
function registryOf(entries) {
   const skills = createSkillRegistry();
   for (const entry of entries) {
      skills.register(entry, 'plugin');
   }
   return skills;
}

/**
 * Click a shown notification by its id.
 * @param {string} id - The notification id.
 * @returns {void}
 */
function clickNotice(id) {
   document.querySelector(`li.notification[data-id="${id}"]`).click();
}

/** @type {import('vitest').Mock} The open callback handed to the notice. */
let open;

/**
 * The decision reader handed to the notice: no decisions are stored.
 * @type {() => object[]}
 */
const read = () => [];

/** @type {object} The notifications object the tests replace. */
const realNotifications = ui.notifications;

beforeEach(() => {
   document.body.innerHTML = '<ol id="notifications"></ol>';
   open = vi.fn();
   ui.notifications = {
      info: vi.fn(() => {
         document.getElementById('notifications').insertAdjacentHTML(
            'beforeend',
            '<li class="notification" data-id="7"></li>',
         );
         return { id: 7 };
      }),
   };
});

afterEach(() => {
   ui.notifications = realNotifications;
   document.body.innerHTML = '';
});

describe('noticeSkillReview', () => {
   it('announces how many skills need review once the registrations settle', async () => {
      const count = await noticeSkillReview({
         skills: registryOf([risky('a'), risky('b')]),
         read,
         open,
      });
      expect(count).toBe(2);
      expect(ui.notifications.info).toHaveBeenCalledTimes(1);
      expect(ui.notifications.info).toHaveBeenCalledWith('WIRETAP.SkillReview.Notice', {
         format: { count: '2' },
         permanent: true,
      });
   });

   it('uses the one-skill text for one skill', async () => {
      await noticeSkillReview({
         skills: registryOf([risky('a')]),
         read,
         open,
      });
      expect(ui.notifications.info.mock.calls[0][0]).toBe('WIRETAP.SkillReview.NoticeOne');
   });

   it('shows nothing when every risky skill is decided for its version', async () => {
      const a = risky('a');
      const count = await noticeSkillReview({
         skills: registryOf([a, skillEntry()]),
         read: () => [{ name: 'my-mod__a', sha256: inspectSkill(a.files).sha256, decision: 'allow' }],
         open,
      });
      expect(count).toBe(0);
      expect(ui.notifications.info).not.toHaveBeenCalled();
   });

   it('waits for a registration still reading its files', async () => {
      const skills = registryOf([]);
      /**
       * Lets the tracked registration finish.
       * @type {() => void}
       */
      let release = () => {};
      const reading = new Promise((resolve) => {
         release = resolve;
      });
      skills.track(reading.then(() => {
         skills.register(risky('a'), 'plugin');
      }));
      const pending = noticeSkillReview({
         skills,
         read,
         open,
      });
      release();
      expect(await pending).toBe(1);
   });

   it('opens the review once when its notice is clicked', async () => {
      await noticeSkillReview({
         skills: registryOf([risky('a')]),
         read,
         open,
      });
      document.getElementById('notifications').insertAdjacentHTML(
         'beforeend',
         '<li class="notification" data-id="8"></li>',
      );
      clickNotice('8');
      expect(open).not.toHaveBeenCalled();
      clickNotice('7');
      expect(open).toHaveBeenCalledTimes(1);
      clickNotice('7');
      expect(open).toHaveBeenCalledTimes(1);
   });
});
