// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { inspectSkill } from '../../shared/skills.js';
import { sanitizeSkills } from '../../server/skillRegistry.ts';
import { skillEntry, skillText } from './scriptFixtures.js';

/** @type {string[]} The log lines written during the current test. */
let lines = [];

beforeEach(() => {
   lines = [];
});

describe('sanitizeSkills', () => {
   it('accepts a plugin and a shipped skill and rewrites the frontmatter name', () => {
      const out = sanitizeSkills([
         skillEntry(),
         {
            name: 'wiretap',
            files: [
               {
                  path: 'SKILL.md',
                  text: skillText('x'),
               },
            ],
         },
      ], (l) => lines.push(l));
      expect(out.refused).toBe(0);
      expect(out.skills.map((s) => s.name)).toEqual([
         'my-mod__guide',
         'wiretap',
      ]);
      expect(out.skills[0]).toEqual({
         moduleId: 'my-mod',
         name: 'my-mod__guide',
         description: 'A test guide.',
         files: [
            {
               path: 'SKILL.md',
               text: skillText('my-mod__guide'),
            },
         ],
         sha256: inspectSkill(skillEntry().files).sha256,
         powers: [],
      });
      expect(Object.hasOwn(out.skills[1], 'moduleId')).toBe(false);
   });

   it('refuses a skill whose name repeats an earlier one without case', () => {
      const out = sanitizeSkills([
         skillEntry({
            moduleId: 'Mod',
            name: 'Mod__guide',
         }),
         skillEntry({
            moduleId: 'mod',
            name: 'mod__guide',
         }),
      ], (l) => lines.push(l));
      expect(out.skills.map((s) => s.name)).toEqual(['Mod__guide']);
      expect(out.refused).toBe(1);
      expect(lines).toEqual(['Wiretap sidecar | registry refused skill "mod__guide": duplicate name in this registry '
         + '(skill names are compared without case)']);
   });

   it('carries the powers and the hash of the files as the client sent them', () => {
      /** @type {{ path: string, text: string }[]} A SKILL.md that pre-approves a tool. */
      const files = [
         {
            path: 'SKILL.md',
            text: '---\nname: risky\ndescription: d\nallowed-tools: Read\n---\nB\n',
         },
      ];
      const [risky] = sanitizeSkills([
         skillEntry({
            name: 'my-mod__risky',
            files,
         }),
      ], (l) => lines.push(l)).skills;
      expect(risky.powers).toEqual(inspectSkill(files).powers);
      expect(risky.powers.map((p) => p.kind)).toEqual(['allowed-tools']);
      expect(risky.sha256).toBe(inspectSkill(files).sha256);
      expect(risky.sha256).not.toBe(inspectSkill(risky.files).sha256);
   });

   it('refuses hostile entries one by one, logs each, and never throws', () => {
      /** @type {object} An entry whose name getter throws. */
      const hostile = {
         get name() {
            throw new Error('boom');
         },
      };
      const out = sanitizeSkills([
         null,
         7,
         hostile,
         skillEntry({
            files: [
               {
                  path: '../x.md',
                  text: 'x',
               },
            ],
         }),
         skillEntry(),
      ], (l) => lines.push(l));
      expect(out.skills.map((s) => s.name)).toEqual(['my-mod__guide']);
      expect(out.refused).toBe(4);
      expect(lines[0]).toBe('Wiretap sidecar | registry refused skill "#0": a skill entry must be an object '
         + '{ moduleId?, name, files }');
      expect(lines[2]).toBe('Wiretap sidecar | registry refused skill "#2": the skill entry is unreadable');
   });

   it('lists the name and reason of each refused skill', () => {
      const out = sanitizeSkills([
         skillEntry({
            moduleId: 'Mod',
            name: 'Mod__guide',
         }),
         skillEntry({
            moduleId: 'mod',
            name: 'mod__guide',
         }),
      ], (l) => lines.push(l));
      expect(out.refusals).toEqual([
         {
            name: 'mod__guide',
            reason: 'duplicate name in this registry (skill names are compared without case)',
         },
      ]);
   });

   it('lists at most 10 refused skills and keeps the true count', () => {
      const out = sanitizeSkills(Array.from({ length: 12 }, () => null), (l) => lines.push(l));
      expect(out.refused).toBe(12);
      expect(out.refusals).toHaveLength(10);
      expect(out.refusals[9].name).toBe('#9');
   });

   it('lists hostile names and long reasons cleaned and within their byte bounds', () => {
      const control = String.fromCharCode(1, 7, 27);
      const out = sanitizeSkills([
         skillEntry({
            name: `${control}[31m${'x'.repeat(600)}`,
         }),
         skillEntry({
            files: [
               skillEntry().files[0],
               {
                  path: `${control}${'p'.repeat(300)}`,
                  text: 'x',
               },
            ],
         }),
      ], (l) => lines.push(l));
      expect(out.refused).toBe(2);
      expect(out.refusals).toHaveLength(2);
      for (const refusal of out.refusals) {
         expect(refusal.name).not.toMatch(/\p{Cc}/u);
         expect(refusal.reason).not.toMatch(/\p{Cc}/u);
         expect(Buffer.byteLength(refusal.name)).toBeLessThanOrEqual(48);
         expect(Buffer.byteLength(refusal.reason)).toBeLessThanOrEqual(200);
      }
      expect(out.refusals[0].name).toMatch(/^ {3}\[31mx+…$/);
      expect(out.refusals[1].reason).toMatch(/^files\[1\]\.path " {3}p+…" is not a safe relative path/);
      expect(Buffer.byteLength(out.refusals[1].reason)).toBeGreaterThan(190);
   });

   it('labels an entry with no string name by its position', () => {
      const out = sanitizeSkills([
         skillEntry(),
         { files: [] },
      ], (l) => lines.push(l));
      expect(out.refusals.map((refusal) => refusal.name)).toEqual(['#1']);
   });
});
