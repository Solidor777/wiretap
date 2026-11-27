import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, it, expect, vi } from 'vitest';
import { inspectSkill, SKILL_POWER_REASONS } from '$shared/skills.js';
import { createSkillRegistry } from '~/bridge/skillRegistry.js';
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
   });
   render(SkillReview, {
      props: {
         skills,
         read,
         write,
      },
   });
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
      const props = {
         skills,
         read: () => stored,
         write: async (next) => {
            stored = next;
         },
      };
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
});
