// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { RESERVED_SCRIPT_NAMES } from '../../shared/scripts.js';
import { validateSkillEntry } from '../../shared/skills.js';
import { SHIPPED_SKILL_FILES } from '../../src/bridge/shippedSkills.js';
import { SHIPPED_SCRIPTS } from '../../src/bridge/scripts/index.js';
import { findToolMentions } from './contextBudgetHarness.js';

/** @type {string} The module root. */
const MODULE_ROOT = path.join(import.meta.dirname, '..', '..');

/** @type {string} The user-facing skill file shipped at the module root. */
const SKILL_FILE = path.join(import.meta.dirname, '..', '..', 'skills', 'wiretap', 'SKILL.md');

/** @type {string} The skill text. */
const text = fs.readFileSync(SKILL_FILE, 'utf8').replace(/\r\n/g, '\n');

/** @type {string} The text of the skill's reference file, read on demand by the agent. */
const reference = fs.readFileSync(path.join(path.dirname(SKILL_FILE), 'reference.md'), 'utf8').replace(/\r\n/g, '\n');

/**
 * Splits markdown text into its paragraphs and list items, so a test can check that two words are taught together.
 * A list item starts at a line opening with "- " and runs over its wrapped lines; a blank line ends a paragraph.
 * @param {string} markdown - The markdown text.
 * @returns {string[]} Each paragraph or list item as one string.
 */
function blocksOf(markdown) {
   /** @type {string[]} The finished blocks. */
   const blocks = [];
   /** @type {string[]} The lines of the block being read. */
   let current = [];
   for (const line of markdown.split('\n')) {
      if (line.trim() === '' || line.startsWith('- ')) {
         if (current.length > 0) {
            blocks.push(current.join('\n'));
         }
         current = line.trim() === '' ? [] : [line];
      } else {
         current.push(line);
      }
   }
   if (current.length > 0) {
      blocks.push(current.join('\n'));
   }
   return blocks;
}

describe('the user-facing wiretap skill', () => {
   it('has a name and a description in its frontmatter', () => {
      const match = /^---\nname: wiretap\ndescription: (.+)\n---\n/.exec(text);
      expect(match, 'frontmatter with name and description').not.toBeNull();
      expect(match[1].length).toBeGreaterThan(20);
   });

   it('stays short, since its body is paid for whenever it is loaded', () => {
      expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(86);
   });

   it('names every shipped script and every sidecar built-in as mcp__wiretap__<tool>', () => {
      const mentioned = findToolMentions(text);
      for (const name of [
         ...SHIPPED_SCRIPTS.map((entry) => entry.definition.name),
         ...RESERVED_SCRIPT_NAMES,
      ]) {
         expect(mentioned, name).toContain(name);
      }
   });

   it('ships every listed file as a valid skill entry', () => {
      /** @type {{ path: string, text: string }[]} The shipped files read from disk, relative to the skill folder. */
      const files = SHIPPED_SKILL_FILES.map((file) => ({
         path: file.slice('skills/wiretap/'.length),
         text: fs.readFileSync(path.join(MODULE_ROOT, file), 'utf8'),
      }));
      expect(validateSkillEntry({
         name: 'wiretap',
         files,
      }).ok).toBe(true);
   });

   it('points to its reference file and says how to read it', () => {
      expect(text).toContain('`reference.md`');
      expect(text).toContain('file: "reference.md"');
   });

   it('tells the agent to dry-run update_matching, back up the matches first and pass timeoutMs for a large edit',
      () => {
         /** @type {string[]} The paragraphs and list items that teach update_matching. */
         const teaching = blocksOf(text).filter((block) => block.includes('update_matching'));
         expect(teaching.length, 'a paragraph or list item naming update_matching').toBeGreaterThan(0);
         expect(teaching.some((block) => block.includes('mcp__wiretap__update_matching')), 'full tool name')
            .toBe(true);
         for (const word of [
            'dryRun',
            'mcp__wiretap__backup_documents',
            'timeoutMs',
         ]) {
            expect(teaching.some((block) => block.includes(word)), `${word} beside update_matching`).toBe(true);
         }
      });

   it('lists the filter operators, sort and parentType in its reference', () => {
      for (const word of [
         '!=',
         '<=',
         '>=',
         '~/',
         '!~/',
         'sort',
         'parentType',
      ]) {
         expect(reference, word).toContain(word);
      }
   });

   it('names no tool that does not exist', () => {
      const known = new Set([
         ...SHIPPED_SCRIPTS.map((entry) => entry.definition.name),
         ...RESERVED_SCRIPT_NAMES,
      ]);
      for (const mention of findToolMentions(text)) {
         expect(known.has(mention), mention).toBe(true);
      }
   });
});
