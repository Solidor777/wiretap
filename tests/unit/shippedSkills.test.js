import { describe, it, expect, beforeEach } from 'vitest';
import { createSkillRegistry } from '~/bridge/skillRegistry.js';
import { SHIPPED_SKILL_FILES, registerShippedSkills } from '~/bridge/shippedSkills.js';
import { skillText } from './scriptFixtures.js';

/** @type {string[]} The registry's log lines. */
let lines;

/** @type {ReturnType<typeof createSkillRegistry>} The registry the shipped skill registers on. */
let skills;

beforeEach(() => {
   lines = [];
   skills = createSkillRegistry({ log: (line) => lines.push(line) });
});

describe('registerShippedSkills', () => {
   it('lists the shipped skill files, SKILL.md first, then its reference file', () => {
      expect(SHIPPED_SKILL_FILES).toEqual([
         'skills/wiretap/SKILL.md',
         'skills/wiretap/reference.md',
      ]);
      expect(Object.isFrozen(SHIPPED_SKILL_FILES)).toBe(true);
   });

   it('reads the wiretap skill and its reference file from the wiretap module and registers them as shipped', async () => {
      /** @type {string[]} The paths read. */
      const reads = [];
      /** @type {string} The text the fake server serves for the reference file. */
      const referenceText = '# MOCK_REFERENCE\n';
      await expect(registerShippedSkills({
         skills,
         readText: async (path) => {
            reads.push(path);
            return path.endsWith('/reference.md') ? referenceText : skillText('wiretap');
         },
      })).resolves.toEqual({
         ok: true,
         name: 'wiretap',
      });
      expect(reads).toEqual([
         'modules/wiretap/skills/wiretap/SKILL.md',
         'modules/wiretap/skills/wiretap/reference.md',
      ]);
      expect(skills.skills()).toEqual([
         {
            name: 'wiretap',
            files: [
               {
                  path: 'SKILL.md',
                  text: skillText('wiretap'),
               },
               {
                  path: 'reference.md',
                  text: referenceText,
               },
            ],
         },
      ]);
   });

   it('logs and resolves the refusal when the file cannot be read', async () => {
      /** @type {{ ok: boolean }} The refusal the failed read resolves. */
      const outcome = await registerShippedSkills({
         skills,
         readText: async () => {
            throw new Error('HTTP 404');
         },
      });
      expect(outcome.ok).toBe(false);
      expect(lines.at(-1)).toBe('Wiretap | shipped skill "wiretap" was not registered: file "skills/wiretap/SKILL.md" '
         + 'could not be read from modules/wiretap/skills/wiretap/SKILL.md: HTTP 404');
      expect(skills.skills()).toEqual([]);
   });
});
