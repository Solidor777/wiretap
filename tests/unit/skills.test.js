// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
   isSafeSkillPath,
   parseSkillFrontmatter,
   rewriteSkillName,
   validateSkillEntry,
} from '../../shared/skills.js';

/**
 * Build a SKILL.md text with the given frontmatter values and a one-line body.
 * @param {string} name - The frontmatter name value.
 * @param {string} description - The frontmatter description value.
 * @returns {string} The SKILL.md text.
 */
function text(name, description) {
   return `---\nname: ${name}\ndescription: ${description}\n---\nBody.\n`;
}

/**
 * Build a valid plugin skill entry, with fields replaced by the overrides.
 * @param {object} [overrides] - Fields that replace the defaults.
 * @returns {object} The skill entry.
 */
function entry(overrides) {
   return {
      moduleId: 'my-mod',
      name: 'my-mod__guide',
      files: [
         {
            path: 'SKILL.md',
            text: text('guide', 'A test guide.'),
         },
      ],
      ...overrides,
   };
}

describe('isSafeSkillPath', () => {
   it('accepts safe relative paths', () => {
      for (const ok of [
         'SKILL.md',
         'references/fields.md',
         'a/b/c-d_e.1.md',
         'x'.repeat(64),
      ]) {
         expect(isSafeSkillPath(ok), ok).toBe(true);
      }
   });

   it('refuses traversal, absolute, backslash, dot-led, trailing-dot, device and oversized paths', () => {
      for (const bad of [
         '',
         '../x.md',
         'a/../b.md',
         './a.md',
         '/abs.md',
         'C:/x.md',
         'a\\b.md',
         'a//b.md',
         'a/',
         '.claude-plugin/plugin.json',
         '.mcp.json',
         'a/.hidden',
         'name.',
         'CON',
         'nul.md',
         'Lpt1.txt',
         'a b.md',
         'é.md',
         'a/'.repeat(8) + 'b.md',
         [
            'x'.repeat(64),
            'x'.repeat(64),
            'x'.repeat(40),
         ].join('/'),
         1,
         null,
      ]) {
         expect(isSafeSkillPath(bad), String(bad)).toBe(false);
      }
   });
});

describe('parseSkillFrontmatter', () => {
   it('reads name and a one-line description from the frontmatter', () => {
      expect(parseSkillFrontmatter(text('guide', 'A guide.'))).toEqual({
         ok: true,
         name: 'guide',
         description: 'A guide.',
      });
      expect(parseSkillFrontmatter('---\r\nname: g\r\ndescription: "A: guide."\r\n---\r\nB')).toEqual({
         ok: true,
         name: 'g',
         description: 'A: guide.',
      });
   });

   it('reads the shipped wiretap skill', () => {
      /** @type {string} The SKILL.md Wiretap ships. */
      const shipped = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'skills', 'wiretap', 'SKILL.md'),
         'utf8');
      expect(parseSkillFrontmatter(shipped)).toMatchObject({
         ok: true,
         name: 'wiretap',
      });
   });

   it('refuses a SKILL.md without usable frontmatter', () => {
      /** @type {string} The reason for a text that does not open and close a frontmatter block. */
      const start = 'SKILL.md must start with YAML frontmatter: a --- line, a name: line and a description: line, '
         + 'then a --- line';
      expect(parseSkillFrontmatter('# Guide\n')).toEqual({
         ok: false,
         reason: start,
      });
      expect(parseSkillFrontmatter('---\nname: g\ndescription: d\n')).toEqual({
         ok: false,
         reason: start,
      });
      expect(parseSkillFrontmatter('---\ndescription: d\n---\n').reason).toBe('SKILL.md frontmatter has no name: line');
      expect(parseSkillFrontmatter('---\nname: g\n---\n').reason).toBe('SKILL.md frontmatter has no description: line');
      expect(parseSkillFrontmatter('---\nname: g\ndescription: >\n  folded\n---\n').reason)
         .toBe('description must be one non-empty line without control characters');
      expect(parseSkillFrontmatter(text('g', 'd'.repeat(1537))).reason)
         .toBe('description is 1537 characters; Claude Code shows at most 1536');
   });
});

describe('rewriteSkillName', () => {
   it('rewrites only the frontmatter name line', () => {
      expect(rewriteSkillName('---\nname: guide\ndescription: d\n---\nname: body\n', 'my-mod__guide'))
         .toBe('---\nname: my-mod__guide\ndescription: d\n---\nname: body\n');
      expect(rewriteSkillName('---\r\nname: g\r\ndescription: d\r\n---\r\n', 'm__g'))
         .toBe('---\r\nname: m__g\r\ndescription: d\r\n---\r\n');
   });
});

describe('validateSkillEntry', () => {
   it('accepts a plugin entry and a shipped entry as fresh copies with the description', () => {
      /** @type {object} The submitted entry. */
      const input = entry();
      /** @type {ReturnType<typeof validateSkillEntry>} The outcome for the plugin entry. */
      const outcome = validateSkillEntry(input);
      expect(outcome).toEqual({
         ok: true,
         skill: {
            moduleId: 'my-mod',
            name: 'my-mod__guide',
            description: 'A test guide.',
            files: input.files,
         },
      });
      expect(outcome.skill.files).not.toBe(input.files);
      /** @type {ReturnType<typeof validateSkillEntry>} The outcome for the shipped entry. */
      const shipped = validateSkillEntry({
         name: 'wiretap',
         files: input.files,
      });
      expect(shipped.ok).toBe(true);
      expect(Object.hasOwn(shipped.skill, 'moduleId')).toBe(false);
   });

   it('refuses bad names and module ids with the pinned reasons', () => {
      expect(validateSkillEntry(entry({ name: 'my-mod__' })).reason)
         .toBe('name must be <moduleId>__<skill>, where <skill> uses only A-Z, a-z, 0-9, _ and -');
      expect(validateSkillEntry(entry({ name: 'other__guide' })).ok).toBe(false);
      expect(validateSkillEntry(entry({ name: `my-mod__${'g'.repeat(57)}` })).reason)
         .toBe('name is 65 characters; a skill name may be at most 64');
      expect(validateSkillEntry(entry({
         moduleId: 'my.mod',
         name: 'my.mod__guide',
      })).reason).toBe('moduleId must be your '
         + "module's id from module.json: one or more of A-Z, a-z, 0-9, _ and - (no dots or spaces)");
      for (const name of [
         'helper',
         'con',
         'Wiretap',
         'wire__tap',
      ]) {
         expect(validateSkillEntry({
            name,
            files: entry().files,
         }).reason, name).toBe('a shipped skill name must be one of: wiretap');
      }
   });

   it('refuses bad file lists with the pinned reasons', () => {
      /** @type {{ path: string, text: string }} A valid SKILL.md file. */
      const skill = entry().files[0];
      /**
       * Build a one-character file at a path.
       * @param {string} filePath - Where the file sits in the skill folder.
       * @returns {{ path: string, text: string }} A skill file whose text is `x`.
       */
      const file = (filePath) => ({
         path: filePath,
         text: 'x',
      });
      expect(validateSkillEntry(entry({ files: [] })).reason).toBe('files must list 1 to 32 files, SKILL.md first');
      expect(validateSkillEntry(entry({
         files: [
            skill,
            ...Array.from({ length: 32 }, (v, i) => file(`f${i}.md`)),
         ],
      })).reason).toBe('files must list 1 to 32 files, SKILL.md first');
      expect(validateSkillEntry(entry({ files: [file('README.md')] })).reason).toBe('files[0].path must be SKILL.md');
      expect(validateSkillEntry(entry({
         files: [
            skill,
            file('A.md'),
            file('a.md'),
         ],
      })).reason).toBe('files[2].path repeats an earlier path (paths are compared without case)');
      expect(validateSkillEntry(entry({
         files: [
            skill,
            file('refs'),
            file('Refs/a.md'),
         ],
      })).reason).toBe("files[1].path is a folder of another file's path");
      expect(validateSkillEntry(entry({
         files: [
            skill,
            file('../x.md'),
         ],
      })).reason).toMatch(/^files\[1\]\.path "\.\.\/x\.md" is not a safe relative path/);
      expect(validateSkillEntry(entry({
         files: [
            skill,
            {
               path: 'a.md',
               text: 'é'.repeat(131_073),
            },
         ],
      })).reason).toBe('files[1].text is 262146 UTF-8 bytes; a skill file may be at most 262144');
      expect(validateSkillEntry(entry({
         files: [
            skill,
            'a.md',
         ],
      })).reason).toBe('files[1] must be { path, text }');
   });

   it('never throws and reads own properties only', () => {
      expect(validateSkillEntry(null)).toEqual({
         ok: false,
         reason: 'a skill entry must be an object { moduleId?, name, files }',
      });
      expect(validateSkillEntry([]).ok).toBe(false);
      expect(validateSkillEntry({
         get name() {
            throw new Error('boom');
         },
      })).toEqual({
         ok: false,
         reason: 'the skill entry is unreadable',
      });
      expect(validateSkillEntry(Object.create(entry())).ok).toBe(false);
   });
});
