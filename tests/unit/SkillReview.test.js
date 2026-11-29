import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { inspectSkill, SKILL_POWER_REASONS } from '$shared/skills.js';
import { createSkillRegistry } from '~/bridge/skillRegistry.js';
import { createDecisionStore } from '~/bridge/skillReview.js';
import SkillReview from '~/components/SkillReview.svelte';
import { skillEntry } from './scriptFixtures.js';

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
 * Tell the open review windows that the skill decisions changed, as Foundry's client backend does by calling the
 * Setting update hook once the world collection holds a written value.
 * @returns {void}
 */
function announceDecisions() {
   Hooks.call('updateSetting', { key: 'wiretap.skillDecisions' }, {}, {}, 'gm-id');
}

/**
 * Render the review window over a registry holding the given skills and an in-memory decision store.
 * @param {object[]} entries - The plugin skill entries to register.
 * @returns {{ skills: object, write: import('vitest').Mock }} The registry and the write spy.
 */
function renderReview(entries) {
   const skills = createSkillRegistry();
   for (const entry of entries) {
      skills.register(entry, 'plugin');
   }
   /** @type {object[]} The stored decisions. */
   let stored = [];
   const read = () => stored;
   const write = vi.fn(async (next) => {
      stored = next;
      announceDecisions();
   });
   render(SkillReview, { props: reviewProps(skills, read, write) });
   return {
      skills,
      write,
   };
}

/**
 * Find the list item of one skill.
 * @param {string} name - The registered skill name.
 * @returns {HTMLElement} The item.
 */
function row(name) {
   return document.querySelector(`[data-skill="${name}"]`);
}

/**
 * Build the review window's props over one decision store made from a reader and a writer; windows rendered with the
 * same props share the store, as every window of one client does.
 * @param {object} skills - The skill registry.
 * @param {() => object[]} read - Reads the stored decisions.
 * @param {(next: object[]) => Promise<void>} write - Stores the decisions.
 * @returns {{ skills: object, store: import('~/bridge/skillReview.js').DecisionStore }} The window's props.
 */
function reviewProps(skills, read, write) {
   return {
      skills,
      store: createDecisionStore(read, write),
   };
}

afterEach(() => {
   vi.unstubAllGlobals();
});

describe('SkillReview.svelte', () => {
   it('shows each risky skill with its module, reasons and snippet', () => {
      renderReview([risky('a')]);
      const item = row('my-mod__a');
      expect(within(item).getByText('my-mod__a')).toBeTruthy();
      expect(within(item).getByText('WIRETAP.SkillReview.Module')).toBeTruthy();
      expect(item.textContent).toContain(SKILL_POWER_REASONS['allowed-tools']);
      expect(SKILL_POWER_REASONS['allowed-tools']).toBe('Pre-approves tools, so the agent can use them without asking');
      expect(item.querySelector('code').textContent).toBe('allowed-tools: Read');
   });

   it('allows a skill by its exact hash and shows the new state', async () => {
      const { write } = renderReview([risky('a')]);
      const item = row('my-mod__a');
      await fireEvent.click(within(item).getByRole('button', { name: 'WIRETAP.SkillReview.Allow' }));
      await tick();
      expect(write).toHaveBeenCalledWith([{ name: 'my-mod__a', sha256: sha(risky('a')), decision: 'allow' }]);
      expect(within(item).getByText('WIRETAP.SkillReview.State.Allowed')).toBeTruthy();
      expect(within(item).getByRole('button', { name: 'WIRETAP.SkillReview.Allow' }).disabled).toBe(true);
      expect(within(item).getByRole('button', { name: 'WIRETAP.SkillReview.Block' }).disabled).toBe(false);
   });

   it('blocks a skill', async () => {
      const { write } = renderReview([risky('a')]);
      const item = row('my-mod__a');
      await fireEvent.click(within(item).getByRole('button', { name: 'WIRETAP.SkillReview.Block' }));
      await tick();
      expect(write).toHaveBeenCalledWith([{ name: 'my-mod__a', sha256: sha(risky('a')), decision: 'block' }]);
      expect(within(item).getByText('WIRETAP.SkillReview.State.Blocked')).toBeTruthy();
      expect(within(item).getByRole('button', { name: 'WIRETAP.SkillReview.Block' }).disabled).toBe(true);
   });

   it('shows a skill registered while the window is open', async () => {
      const { skills } = renderReview([risky('a')]);
      expect(row('my-mod__b')).toBeNull();
      skills.register(risky('b'), 'plugin');
      await tick();
      expect(row('my-mod__b')).not.toBeNull();
   });

   it('shows the empty text when no skill can run commands', () => {
      renderReview([skillEntry()]);
      expect(screen.getByText('WIRETAP.SkillReview.Empty')).toBeTruthy();
      expect(document.querySelector('[data-skill]')).toBeNull();
   });

   it('keeps a decision another window stored since this window opened', async () => {
      const skills = createSkillRegistry();
      skills.register(risky('a'), 'plugin');
      skills.register(risky('b'), 'plugin');
      /** @type {object[]} The decisions both windows share. */
      let stored = [];
      /** @type {object} The props both windows are rendered with. */
      const props = reviewProps(skills, () => stored, async (next) => {
         stored = next;
         announceDecisions();
      });
      const first = render(SkillReview, { props }).container;
      const second = render(SkillReview, { props }).container;
      const firstRow = first.querySelector('[data-skill="my-mod__a"]');
      await fireEvent.click(within(firstRow).getByRole('button', { name: 'WIRETAP.SkillReview.Block' }));
      await tick();
      const secondRow = second.querySelector('[data-skill="my-mod__b"]');
      await fireEvent.click(within(secondRow).getByRole('button', { name: 'WIRETAP.SkillReview.Allow' }));
      await tick();
      expect(stored).toEqual(expect.arrayContaining([
         {
            name: 'my-mod__a',
            sha256: sha(risky('a')),
            decision: 'block',
         },
         {
            name: 'my-mod__b',
            sha256: sha(risky('b')),
            decision: 'allow',
         },
      ]));
      expect(stored).toHaveLength(2);
   });

   it('renders a snippet as text, not markup', () => {
      renderReview([risky('a', '<img src=x onerror=alert(1)>')]);
      const item = row('my-mod__a');
      expect(item.querySelector('img')).toBeNull();
      expect([...item.querySelectorAll('code')].some((code) => code.textContent.includes('<img'))).toBe(true);
   });

   it('keeps both decisions when two windows click within one save round trip', async () => {
      const skills = createSkillRegistry();
      skills.register(risky('a'), 'plugin');
      skills.register(risky('b'), 'plugin');
      /** @type {object[]} The decisions both windows share. */
      let stored = [];
      /** @type {(() => void)[]} The writes not yet landed, in the order they were sent. */
      const unlanded = [];
      /** @type {object} The props both windows are rendered with; a write lands only when the test lets it. */
      const props = reviewProps(skills, () => stored, (next) => new Promise((resolve) => {
         unlanded.push(() => {
            stored = next;
            announceDecisions();
            resolve();
         });
      }));
      const first = render(SkillReview, { props }).container;
      const second = render(SkillReview, { props }).container;
      const firstRow = first.querySelector('[data-skill="my-mod__a"]');
      const secondRow = second.querySelector('[data-skill="my-mod__b"]');
      await fireEvent.click(within(firstRow).getByRole('button', { name: 'WIRETAP.SkillReview.Block' }));
      await fireEvent.click(within(secondRow).getByRole('button', { name: 'WIRETAP.SkillReview.Allow' }));
      // Land each write, then let the queued write after it start, until none is left.
      while (unlanded.length > 0) {
         unlanded.shift()();
         await new Promise((resolve) => {
            setTimeout(resolve, 0);
         });
      }
      expect(stored).toEqual([
         {
            name: 'my-mod__a',
            sha256: sha(risky('a')),
            decision: 'block',
         },
         {
            name: 'my-mod__b',
            sha256: sha(risky('b')),
            decision: 'allow',
         },
      ]);
   });

   it('shows a decision stored elsewhere once the wiretap.skillDecisions setting changes', async () => {
      const skills = createSkillRegistry();
      skills.register(risky('a'), 'plugin');
      /** @type {object[]} The stored decisions. */
      let stored = [];
      render(SkillReview, {
         props: reviewProps(skills, () => stored, async (next) => {
            stored = next;
            announceDecisions();
         }),
      });
      stored = [
         {
            name: 'my-mod__a',
            sha256: sha(risky('a')),
            decision: 'allow',
         },
      ];
      Hooks.call('updateSetting', { key: 'wiretap.skillDecisions' }, {}, {}, 'gm-id');
      await tick();
      expect(within(row('my-mod__a')).getByText('WIRETAP.SkillReview.State.Allowed')).toBeTruthy();
   });

   it('tells the GM when the decisions cannot be stored', async () => {
      const error = vi.fn();
      vi.stubGlobal('ui', { notifications: { error } });
      const skills = createSkillRegistry();
      skills.register(risky('a'), 'plugin');
      render(SkillReview, {
         props: reviewProps(skills, () => [], async () => {
            throw new Error('denied');
         }),
      });
      const item = row('my-mod__a');
      await fireEvent.click(within(item).getByRole('button', { name: 'WIRETAP.SkillReview.Allow' }));
      await vi.waitFor(() => {
         expect(error).toHaveBeenCalledWith('WIRETAP.SkillReview.WriteFailed');
      }, { timeout: 1000 });
      await tick();
      expect(within(item).getByText('WIRETAP.SkillReview.State.Review')).toBeTruthy();
      expect(within(item).getByRole('button', { name: 'WIRETAP.SkillReview.Allow' }).disabled).toBe(false);
   });
});
