// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DISPATCH_GUIDE_LINE, SKILL_TOOL_DESCRIPTION, createSkillTool } from '../../server/skillTool.ts';
import { skillText } from './scriptFixtures.js';

/**
 * Build a registry skill as the sidecar holds it after sanitizing.
 * @param {string} name - The registered skill name.
 * @param {string} description - The frontmatter description.
 * @param {Array<[string, string]>} [files] - The `[path, text]` pairs, `SKILL.md` first; default one SKILL.md.
 * @returns {import('../../server/skillRegistry.ts').RegistrySkill} The sanitized entry, with a placeholder hash and no
 * powers.
 */
function skill(name, description, files = [['SKILL.md', skillText(name, description)]]) {
   return {
      name,
      description,
      files: files.map(([path, text]) => ({
         path,
         text,
      })),
      sha256: '0'.repeat(64),
      powers: [],
   };
}

/**
 * Read the text of a tool result's first item.
 * @param {import('@modelcontextprotocol/sdk/types.js').CallToolResult} result - What the handler answered.
 * @returns {string} The first item's text.
 */
function text(result) {
   return result.content[0].text;
}

/** @type {import('../../server/skillRegistry.ts').RegistrySkill[]} The skills the fake bridge lists. */
let current;
/** @type {{ skills: import('vitest').Mock }} The fake bridge whose `skills` returns `current` at call time. */
let bridge;

beforeEach(() => {
   current = [
      skill('wiretap', 'Use Wiretap.'),
      skill('my-mod__guide', 'A test guide.', [
         ['SKILL.md', skillText('my-mod__guide')],
         ['references/a.md', 'A'],
      ]),
   ];
   bridge = { skills: vi.fn(() => current) };
});

describe('read_skill', () => {
   it('defines read_skill within the description target and the listed-size budget', () => {
      const tool = createSkillTool(bridge)();
      expect(tool.name).toBe('read_skill');
      expect(tool.description).toBe(SKILL_TOOL_DESCRIPTION);
      expect(tool.description.length).toBeLessThanOrEqual(160);
      expect(Object.keys(tool.inputSchema).sort()).toEqual([
         'file',
         'name',
      ]);
   });

   it('lists [name, description] rows sorted by name for the routed endpoint kind', async () => {
      const result = await createSkillTool(bridge)('human').handler({});
      expect(JSON.parse(result.content[0].text)).toEqual({
         skills: [
            [
               'my-mod__guide',
               'A test guide.',
            ],
            [
               'wiretap',
               'Use Wiretap.',
            ],
         ],
      });
      expect(bridge.skills).toHaveBeenCalledWith({ endpoint: 'human' });
      await createSkillTool(bridge)().handler({});
      expect(bridge.skills).toHaveBeenLastCalledWith({});
   });

   it('returns SKILL.md for a name and a supporting file for name and file', async () => {
      const handler = createSkillTool(bridge)().handler;
      expect((await handler({ name: 'my-mod__guide' })).content[0].text).toBe(skillText('my-mod__guide'));
      expect((await handler({
         name: 'my-mod__guide',
         file: 'references/a.md',
      })).content[0].text).toBe('A');
      expect((await handler({
         name: 'my-mod__guide',
         file: 'SKILL.md',
      })).content[0].text).toBe(skillText('my-mod__guide'));
   });

   it('answers unknown names and files and a file without a name with error codes', async () => {
      const handler = createSkillTool(bridge)().handler;
      expect(await handler({ name: 'nope' })).toEqual({
         isError: true,
         content: [
            {
               type: 'text',
               text: 'SKILL_NOT_FOUND: no skill named "nope" is available; call read_skill with no arguments to list '
                  + 'the skills',
            },
         ],
      });
      expect((await handler({
         name: 'my-mod__guide',
         file: 'x.md',
      })).content[0].text).toBe('SKILL_FILE_NOT_FOUND: skill "my-mod__guide" has no file "x.md"; its files are '
         + 'SKILL.md, references/a.md');
      expect((await handler({ file: 'x.md' })).content[0].text).toBe('ARGS_INVALID: file needs a skill name');
   });

   it('cuts an echoed name and path to 64 bytes and replaces their control characters', async () => {
      const handler = createSkillTool(bridge)().handler;
      // 64 characters, 127 UTF-8 bytes: the echo keeps 61 bytes and the 3-byte ellipsis marker.
      const long = `\n${'é'.repeat(63)}`;
      const cut = ` ${'é'.repeat(30)}…`;
      expect((await handler({ name: long })).content[0].text).toBe(`SKILL_NOT_FOUND: no skill named "${cut}" is `
         + 'available; call read_skill with no arguments to list the skills');
      expect((await handler({
         name: 'wiretap',
         file: long,
      })).content[0].text).toBe(`SKILL_FILE_NOT_FOUND: skill "wiretap" has no file "${cut}"; its files are SKILL.md`);
   });

   it('reads the skills at call time', async () => {
      const handler = createSkillTool(bridge)().handler;
      current = [];
      expect(JSON.parse((await handler({})).content[0].text)).toEqual({ skills: [] });
   });
});

describe('read_skill in a dispatcher session', () => {
   it('puts the dispatcher line and an empty line before every file it returns in a dispatcher session', async () => {
      expect(DISPATCH_GUIDE_LINE).toBe('Wiretap dispatcher session: a tool named mcp__wiretap__<tool> here is run with '
         + 'run_script or run_change_script and name: "<tool>", or called directly when it is listed.');
      const handler = createSkillTool(bridge)(undefined, true).handler;
      expect(text(await handler({ name: 'my-mod__guide' })))
         .toBe(`${DISPATCH_GUIDE_LINE}\n\n${skillText('my-mod__guide')}`);
      expect(text(await handler({
         name: 'my-mod__guide',
         file: 'references/a.md',
      }))).toBe(`${DISPATCH_GUIDE_LINE}\n\nA`);
   });

   it('returns the files unchanged in a normal session and lists skills and errors without the line', async () => {
      for (const handler of [
         createSkillTool(bridge)().handler,
         createSkillTool(bridge)(undefined, false).handler,
      ]) {
         expect(text(await handler({ name: 'my-mod__guide' }))).toBe(skillText('my-mod__guide'));
      }
      const dispatcher = createSkillTool(bridge)(undefined, true).handler;
      expect(text(await dispatcher({}))).not.toContain(DISPATCH_GUIDE_LINE);
      expect(JSON.parse(text(await dispatcher({}))).skills).toHaveLength(2);
      expect(text(await dispatcher({ name: 'nope' }))).not.toContain(DISPATCH_GUIDE_LINE);
      expect(text(await dispatcher({ name: 'nope' }))).toMatch(/^SKILL_NOT_FOUND: /);
   });
});
