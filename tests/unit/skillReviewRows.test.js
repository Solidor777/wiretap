import { describe, it, expect, afterEach, vi } from 'vitest';
import { inspectSkill } from '$shared/skills.js';
import {
   countNeedingReview,
   createDecisionStore,
   reviewRows,
   withDecision,
   writeSkillDecisions,
} from '~/bridge/skillReview.js';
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

afterEach(() => {
   vi.restoreAllMocks();
});

describe('skill review rows', () => {
   it('lists only risky plugin skills, in registry order, with their powers', () => {
      const shipped = {
         name: 'wiretap',
         files: risky('x').files,
      };
      const rows = reviewRows([skillEntry(), risky('a'), shipped, risky('b')], []);
      expect(rows.map((row) => row.name)).toEqual(['my-mod__a', 'my-mod__b']);
      expect(rows[0]).toEqual({
         moduleId: 'my-mod',
         name: 'my-mod__a',
         sha256: sha(risky('a')),
         powers: inspectSkill(risky('a').files).powers,
         state: 'review',
      });
   });

   it('reads each row state from the decision for its name and hash', () => {
      const a = risky('a');
      const state = (decisions) => reviewRows([a], decisions)[0].state;
      expect(state([{ name: 'my-mod__a', sha256: sha(a), decision: 'allow' }])).toBe('allowed');
      expect(state([{ name: 'my-mod__a', sha256: sha(a), decision: 'block' }])).toBe('blocked');
      expect(state([{ name: 'my-mod__a', sha256: '0'.repeat(64), decision: 'allow' }])).toBe('changed');
      const decided = [{ name: 'my-mod__a', sha256: '0'.repeat(64), decision: 'block' }];
      expect(countNeedingReview(reviewRows([a, risky('b')], decided))).toBe(2);
   });
});

describe('skill decisions', () => {
   it('replaces the decision for one name and keeps the others in order', () => {
      const others = [{ name: 'x__y', sha256: '1'.repeat(64), decision: 'block' }];
      const once = withDecision(others, 'my-mod__a', '2'.repeat(64), 'allow');
      expect(once).toEqual([...others, { name: 'my-mod__a', sha256: '2'.repeat(64), decision: 'allow' }]);
      expect(once).not.toBe(others);
      expect(withDecision(once, 'x__y', '3'.repeat(64), 'allow')[0])
         .toEqual({ name: 'x__y', sha256: '3'.repeat(64), decision: 'allow' });
   });

   it('writes the decisions to the wiretap.skillDecisions setting', async () => {
      const set = vi.spyOn(game.settings, 'set');
      await writeSkillDecisions([]);
      expect(set).toHaveBeenCalledWith('wiretap', 'skillDecisions', []);
   });

   it('runs the next queued write after a failed one', async () => {
      /** @type {object[]} The stored decisions. */
      let stored = [];
      const write = vi.fn()
         .mockRejectedValueOnce(new Error('denied'))
         .mockImplementationOnce(async (next) => {
            stored = next;
         });
      const store = createDecisionStore(() => stored, write);
      const failed = store.decide('my-mod__a', '1'.repeat(64), 'allow');
      const queued = store.decide('my-mod__b', '2'.repeat(64), 'block');
      await expect(failed).rejects.toThrow('denied');
      await expect(queued).resolves.toBeUndefined();
      expect(write).toHaveBeenCalledTimes(2);
      expect(stored).toEqual([
         {
            name: 'my-mod__b',
            sha256: '2'.repeat(64),
            decision: 'block',
         },
      ]);
   });
});
