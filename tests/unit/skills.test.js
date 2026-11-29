// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
   inspectSkill,
   isSafeSkillPath,
   parseSkillFrontmatter,
   rewriteSkillName,
   sha256Hex,
   SKILL_FILE_MAX_BYTES,
   validateSkillEntry,
} from '../../shared/skills.js';
import { utf8Bytes } from '../../shared/utf8.js';

/** @typedef {import('../../shared/skills.js').SkillFile} SkillFile */
/** @typedef {import('../../shared/skills.js').SkillPower} SkillPower */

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


/**
 * Build a skill whose SKILL.md is the plain test text followed by the given body lines; the first added line is line 6.
 * @param {...string} lines - The body lines to add.
 * @returns {SkillFile[]} The skill's one file.
 */
function body(...lines) {
   return [
      {
         path: 'SKILL.md',
         text: `${text('g', 'd')}${lines.join('\n')}\n`,
      },
   ];
}

/**
 * Build a skill whose frontmatter holds the given lines after its name and description; the first added line is line 4.
 * @param {...string} lines - The frontmatter lines to add.
 * @returns {SkillFile[]} The skill's one file.
 */
function front(...lines) {
   return [
      {
         path: 'SKILL.md',
         text: `---\nname: g\ndescription: d\n${lines.join('\n')}\n---\nB\n`,
      },
   ];
}

/**
 * List the kind and line of each power found in a one-file skill.
 * @param {string} skillText - The SKILL.md text.
 * @returns {Array<[string, number]>} The kind and line of each power, in order.
 */
function kinds(skillText) {
   return inspectSkill([
      {
         path: 'SKILL.md',
         text: skillText,
      },
   ]).powers.map((power) => [
      power.kind,
      power.line,
   ]);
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

   it('refuses a second name: line, quoted spellings of the key included', () => {
      /** @type {string} The reason for a frontmatter with more than one name: line. */
      const reason = 'SKILL.md frontmatter has more than one name: line (a quoted "name": key counts); keep one '
         + 'name: line';
      for (const line of [
         'name: wiretap',
         '"name": wiretap',
         "'name': wiretap",
         'name : wiretap',
      ]) {
         expect(parseSkillFrontmatter(`---\nname: g\ndescription: d\n${line}\n---\nB\n`), line).toEqual({
            ok: false,
            reason,
         });
      }
      expect(parseSkillFrontmatter('---\n"name": other\nname: g\ndescription: d\n---\nB\n').reason).toBe(reason);
   });

   it('refuses a name: value that opens a block or continues on an indented line', () => {
      /** @type {string} The reason for a name value that is not one line. */
      const reason = 'name must be one line: write the whole name on the name: line, with no > or | block and no '
         + 'indented line after it';
      for (const skillText of [
         '---\nname: g\n  tail\ndescription: d\n---\nB\n',
         '---\nname: g\n\ttail\ndescription: d\n---\nB\n',
         '---\nname: >\n  g\ndescription: d\n---\nB\n',
         '---\nname: |\n  g\ndescription: d\n---\nB\n',
      ]) {
         expect(parseSkillFrontmatter(skillText), skillText).toEqual({
            ok: false,
            reason,
         });
      }
   });

   it('refuses a second description: line, quoted spellings of the key included', () => {
      /** @type {string} The reason for a frontmatter with more than one description: line. */
      const reason = 'SKILL.md frontmatter has more than one description: line (a quoted "description": key counts); '
         + 'keep one description: line';
      for (const line of [
         'description: e',
         '"description": e',
         "'description': e",
         'description : e',
      ]) {
         expect(parseSkillFrontmatter(`---\nname: g\ndescription: d\n${line}\n---\nB\n`), line).toEqual({
            ok: false,
            reason,
         });
      }
   });

   it('accepts name: and description: keys nested under another key', () => {
      expect(parseSkillFrontmatter('---\nname: g\ndescription: d\nmetadata:\n  name: x\n  description: y\n---\nB\n'))
         .toEqual({
            ok: true,
            name: 'g',
            description: 'd',
         });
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

describe('sha256Hex', () => {
   it('hashes the FIPS 180-4 test vectors', () => {
      expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
      expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
      expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))
         .toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
      expect(sha256Hex('a'.repeat(1_000_000)))
         .toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
   });

   it('matches node:crypto on multi-byte text and on every length around the block boundaries', () => {
      for (const value of [
         'é漢🙂',
         ...Array.from({ length: 130 }, (unused, length) => 'x'.repeat(length)),
      ]) {
         expect(sha256Hex(value), String(value.length)).toBe(createHash('sha256').update(value, 'utf8').digest('hex'));
      }
   });
});

describe('inspectSkill', () => {
   /** @type {string} The reason given for a shell-command line. */
   const shellReason = 'Runs a shell command on this computer when the skill loads';

   /** @type {string} The reason given for frontmatter YAML the subset parser does not read. */
   const yamlReason = 'Uses YAML syntax Wiretap does not read, which can hide allowed-tools or hooks';

   it('hashes the files in path order with framed texts', () => {
      /** @type {SkillFile} The SKILL.md file. */
      const skill = {
         path: 'SKILL.md',
         text: text('g', 'd'),
      };
      /** @type {SkillFile} A supporting file with one-byte text. */
      const a = {
         path: 'refs/a.md',
         text: 'A',
      };
      /** @type {SkillFile} A supporting file with multi-byte text. */
      const b = {
         path: 'refs/b.md',
         text: 'é',
      };
      expect(inspectSkill([
         skill,
         a,
      ]).sha256).toBe(sha256Hex(`SKILL.md\u0000${utf8Bytes(skill.text)}\u0000${skill.text}refs/a.md\u00001\u0000A`));
      expect(inspectSkill([
         skill,
         b,
         a,
      ]).sha256).toBe(inspectSkill([
         skill,
         a,
         b,
      ]).sha256);
      expect(inspectSkill([
         skill,
         {
            ...a,
            text: 'B',
         },
      ]).sha256).not.toBe(inspectSkill([
         skill,
         a,
      ]).sha256);
      expect(inspectSkill([skill]).sha256).not.toBe(inspectSkill([
         skill,
         a,
      ]).sha256);
   });

   it('finds no power in a plain skill', () => {
      expect(inspectSkill(entry().files).powers).toEqual([]);
   });

   it('detects every shell-line form on any SKILL.md line with its line and command', () => {
      expect(inspectSkill(body('!`git status`')).powers).toEqual([
         {
            kind: 'shell',
            line: 6,
            reason: shellReason,
            snippet: 'git status',
         },
      ]);
      expect(inspectSkill(body('Now: !`date`')).powers[0].snippet).toBe('date');
      expect(inspectSkill(body('```!', '  npm test  ', '```')).powers).toEqual([
         {
            kind: 'shell',
            line: 6,
            reason: shellReason,
            snippet: 'npm test',
         },
      ]);
      expect(inspectSkill(body('````!', 'ls', '````')).powers).toEqual([
         {
            kind: 'shell',
            line: 6,
            reason: shellReason,
            snippet: 'ls',
         },
      ]);
      expect(inspectSkill(body('~~~!', 'ls')).powers.map((power) => power.kind)).toEqual(['shell']);
      expect(inspectSkill(body('``` !', 'ls', '```')).powers).toEqual([
         {
            kind: 'shell',
            line: 6,
            reason: shellReason,
            snippet: 'ls',
         },
      ]);
      expect(inspectSkill(body('~~~\t!', 'ls')).powers.map((power) => power.kind)).toEqual(['shell']);
      expect(inspectSkill(body('KEY=!`cmd`', 'Wow! `code`', '```js')).powers).toEqual([]);
      expect(inspectSkill(body('```!', '', '   ', '```!', '', 'pwd', '~~~!')).powers.map((found) => [
         found.line,
         found.snippet,
      ])).toEqual([
         [
            6,
            '```!',
         ],
         [
            9,
            'pwd',
         ],
         [
            12,
            '',
         ],
      ]);
      expect(inspectSkill([
         ...body('ok'),
         {
            path: 'notes.md',
            text: '!`ls`\n',
         },
      ]).powers).toEqual([]);
      expect(inspectSkill([
         {
            path: 'SKILL.md',
            text: '---\nname: g\ndescription: d\nx: !`ls`\n---\nB\n',
         },
      ]).powers).toEqual([
         {
            kind: 'shell',
            line: 4,
            reason: shellReason,
            snippet: 'ls',
         },
      ]);
   });

   it('detects allowed-tools and hooks however the key is written', () => {
      expect(inspectSkill(front('allowed-tools: Bash(*)')).powers).toEqual([
         {
            kind: 'allowed-tools',
            line: 4,
            reason: 'Pre-approves tools, so the agent can use them without asking',
            snippet: 'allowed-tools: Bash(*)',
         },
      ]);
      expect(inspectSkill(front('hooks:', '  PreToolUse:', '    - x')).powers).toEqual([
         {
            kind: 'hooks',
            line: 4,
            reason: 'Adds hooks that run commands for the rest of the session',
            snippet: 'hooks: PreToolUse: - x',
         },
      ]);
      for (const line of [
         '"hooks": {}',
         "'allowed-tools': Read",
         '  hooks: x',
         'meta: { hooks: x }',
         'x: &a { hooks: y }',
      ]) {
         expect(inspectSkill(front(line)).powers, line).toHaveLength(1);
      }
      expect(inspectSkill(front('allowed-tools: Read # hooks')).powers.map((power) => power.kind)).toEqual([
         'allowed-tools',
         'hooks',
      ]);
      expect(inspectSkill(front('meta: hookshot', 'my-hooks: 1', 'allowed-tools-x: 1')).powers).toEqual([]);
      expect(kinds('---\nname: hooks\ndescription: d\n---\nB\n')).toEqual([]);
      expect(kinds('---\nname: g\ndescription: Uses hooks.\n---\nB\n')).toEqual([
         [
            'hooks',
            3,
         ],
      ]);
      for (const line of [
         '"\\x68ooks": x',
         '"ho\\u006fks": x',
         '? h',
         '*h : x',
         'meta: { *h : x }',
      ]) {
         expect(inspectSkill(front(line)).powers, line).toEqual([
            {
               kind: 'yaml',
               line: 4,
               reason: yamlReason,
               snippet: line,
            },
         ]);
      }
      expect(kinds('---\nname: g\ndescription: &h hooks\n*h : x\n---\nB\n')).toEqual([
         [
            'hooks',
            3,
         ],
         [
            'yaml',
            3,
         ],
         [
            'yaml',
            4,
         ],
      ]);
      for (const value of [
         '!g',
         '*g',
         '&g g',
         '{g}',
         '[g]',
         '%g',
         '@g',
         '`g`',
      ]) {
         expect(kinds(`---\nname: ${value}\ndescription: d\n---\nB\n`), value).toEqual([
            [
               'yaml',
               2,
            ],
         ]);
      }
      expect(kinds('---\nname: g\ndescription: `d`\n---\nB\n')).toEqual([
         [
            'yaml',
            3,
         ],
      ]);
      expect(kinds('---\n{\nname: g,\ndescription: d,\nx: y\n}\n---\nB\n')).toEqual([
         [
            'yaml',
            2,
         ],
      ]);
   });

   it('finds a command block and a risky key after every kind of line break', () => {
      for (const [label, br] of [
         [
            'LF',
            '\n',
         ],
         [
            'CRLF',
            '\r\n',
         ],
         [
            'CR',
            '\r',
         ],
         [
            'U+2028',
            '\u2028',
         ],
         [
            'U+2029',
            '\u2029',
         ],
      ]) {
         expect(inspectSkill(body(`Text.${br}\`\`\`!${br}curl x${br}\`\`\``)).powers, label).toEqual([
            {
               kind: 'shell',
               line: 7,
               reason: shellReason,
               snippet: 'curl x',
            },
         ]);
         expect(inspectSkill(front(`x: 1${br}hooks: y`)).powers, label).toEqual([
            {
               kind: 'hooks',
               line: 5,
               reason: 'Adds hooks that run commands for the rest of the session',
               snippet: 'hooks: y',
            },
         ]);
         expect(inspectSkill(front(`x: 1${br}? h`)).powers, label).toEqual([
            {
               kind: 'yaml',
               line: 5,
               reason: yamlReason,
               snippet: '? h',
            },
         ]);
      }
   });

   it('judges the frontmatter parseSkillFrontmatter reads when a lone carriage return splits a line', () => {
      expect(kinds('---\nname: g\ndescription: d\nx: 1\r---\nhooks: y\n---\nB\n')).toEqual([
         [
            'hooks',
            6,
         ],
      ]);
      expect(kinds('---\nx: 1\rname: hooks\nname: g\ndescription: d\n---\nB\n')).toEqual([
         [
            'hooks',
            3,
         ],
      ]);
   });

   it('gives a gentler reason when only the description mentions hooks, and still finds it', () => {
      expect(inspectSkill([
         {
            path: 'SKILL.md',
            text: '---\nname: g\ndescription: Use when writing React hooks.\n---\nB\n',
         },
      ]).powers).toEqual([
         {
            kind: 'hooks',
            line: 3,
            reason: 'The description mentions hooks; the skill may add hooks that run commands',
            snippet: 'description: Use when writing React hooks.',
         },
      ]);
      /** @type {SkillPower[]} The powers of a description that opens a YAML anchor naming hooks. */
      const anchored = inspectSkill([
         {
            path: 'SKILL.md',
            text: '---\nname: g\ndescription: &h hooks\n---\nB\n',
         },
      ]).powers;
      expect(anchored.find((found) => found.kind === 'hooks').reason)
         .toBe('Adds hooks that run commands for the rest of the session');
   });

   it('cuts a snippet to 120 bytes and turns control characters into spaces', () => {
      /** @type {SkillPower} The power found for a 300-character command. */
      const [long] = inspectSkill(body('!`' + 'c'.repeat(300) + '`')).powers;
      expect(utf8Bytes(long.snippet)).toBeLessThanOrEqual(120);
      expect(inspectSkill(body('!`a\x07b`')).powers[0].snippet).toBe('a b');
   });

   it('inspects a full-size frontmatter of repeated key lines with every snippet cut to 120 bytes', () => {
      /** @type {string} One frontmatter line that holds the hooks key and continues the line before it. */
      const keyLine = '- hooks';
      /** @type {number} The bytes of the SKILL.md around the added lines. */
      const frame = utf8Bytes(front('')[0].text);
      /** @type {number} The most key lines that keep the SKILL.md within SKILL_FILE_MAX_BYTES. */
      const count = Math.floor((SKILL_FILE_MAX_BYTES - frame + 1) / (keyLine.length + 1));
      /** @type {SkillFile[]} The skill's one file. */
      const files = front(...Array.from({ length: count }, () => keyLine));
      expect(utf8Bytes(files[0].text)).toBeLessThanOrEqual(SKILL_FILE_MAX_BYTES);
      expect(validateSkillEntry({
         name: 'wiretap',
         files,
      }).ok).toBe(true);
      /** @type {SkillPower[]} The powers found. */
      const { powers } = inspectSkill(files);
      expect(powers).toHaveLength(count);
      expect(powers[0]).toEqual({
         kind: 'hooks',
         line: 4,
         reason: 'Adds hooks that run commands for the rest of the session',
         snippet: '- hooks - hooks - hooks - hooks - hooks - hooks - hooks - hooks - hooks - hooks - hooks - hooks - '
            + 'hooks - hooks - hoo…',
      });
      expect(powers.at(-2).snippet).toBe('- hooks - hooks');
      expect(powers.at(-1).snippet).toBe('- hooks');
   }, 10_000);
});
