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

   it('tells the agent to dry-run update_matching and to back up the matches first', () => {
      expect(text).toContain('mcp__wiretap__update_matching');
      expect(text).toContain('dryRun');
      expect(text).toContain('mcp__wiretap__backup_documents');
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
