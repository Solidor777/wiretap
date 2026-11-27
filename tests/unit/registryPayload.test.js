import { describe, it, expect, vi } from 'vitest';
import { buildRegistryPayload } from '~/bridge/scripts/registryPayload.js';
import { utf8Bytes } from '$shared/utf8.js';
import { skillEntry, skillText } from './scriptFixtures.js';

/**
 * A shipped definition stand-in: no `moduleId`, padded by its description.
 * @param {string} name - The tool name.
 * @param {number} [size] - The description length in characters.
 * @returns {{ name: string, description: string }} The definition.
 */
const shipped = (name, size = 10) => ({
   name,
   description: 'd'.repeat(size),
});

/**
 * A plugin definition stand-in: an own `moduleId`, padded by its description.
 * @param {string} name - The tool name.
 * @param {number} size - The description length in characters.
 * @returns {{ name: string, moduleId: string, description: string }} The definition.
 */
const plugin = (name, size) => ({
   name,
   moduleId: 'p',
   description: 'd'.repeat(size),
});

/**
 * A skill entry whose SKILL.md text pads to about the given size; a plugin skill when a module id is given.
 * @param {string} name - The registered skill name.
 * @param {number} bytes - The padding length of the SKILL.md text in characters.
 * @param {string} [moduleId] - The owning module's id; none for a shipped skill.
 * @returns {import('$shared/skills.js').SkillEntry} The skill entry.
 */
const big = (name, bytes, moduleId) => {
   /** @type {import('$shared/skills.js').SkillEntry} The entry without a module id. */
   const entry = {
      name,
      files: [
         {
            path: 'SKILL.md',
            text: skillText(name) + 'x'.repeat(bytes),
         },
      ],
   };
   if (moduleId === undefined) {
      return entry;
   }
   return {
      moduleId,
      ...entry,
   };
};

/**
 * Read the left-out entries from the log lines: the kind and the quoted name each line names.
 * @param {import('vitest').Mock} log - The log sink.
 * @returns {string[]} One `<kind> <name>` per line, in log order.
 */
const leftOut = (log) =>
   log.mock.calls.map(([line]) => line.match(/left out plugin (tool|skill) "([^"]+)"/).slice(1).join(' '));

describe('buildRegistryPayload with skills', () => {
   it('holds the scripts and skills when the payload fits', () => {
      const log = vi.fn();
      const shippedScript = shipped('a');
      expect(buildRegistryPayload([shippedScript], [skillEntry()], log)).toEqual({
         apiVersion: 1,
         scripts: [shippedScript],
         skills: [skillEntry()],
      });
      expect(log).not.toHaveBeenCalled();
   });

   it('leaves out plugin skills before plugin tools, the later of equal sizes first, only as far as needed', () => {
      const log = vi.fn();
      const tool = plugin('p__1', 300_000);
      const payload = buildRegistryPayload(
         [
            shipped('a'),
            tool,
         ],
         [
            big('a__s', 400_000, 'a'),
            big('wiretap', 10),
            big('b__s', 400_000, 'b'),
         ],
         log,
      );
      expect(payload.scripts.map((d) => d.name)).toEqual([
         'a',
         'p__1',
      ]);
      expect(payload.skills.map((s) => s.name)).toEqual([
         'a__s',
         'wiretap',
      ]);
      expect(leftOut(log)).toEqual(['skill b__s']);
      expect(log.mock.calls[0][0]).toBe(
         'Wiretap | registry push left out plugin skill "b__s": the registry message would exceed 900000 bytes ' +
            '(the sidecar\'s Socket.IO message bound is 1000000 bytes)',
      );
      expect(utf8Bytes(JSON.stringify(payload))).toBeLessThanOrEqual(900_000);
   });

   it('logs every left-out skill before any left-out tool, and keeps the kept entries in registration order', () => {
      const log = vi.fn();
      const payload = buildRegistryPayload(
         [
            shipped('a'),
            plugin('p__1', 300_000),
            shipped('b'),
         ],
         [
            big('a__s', 400_000, 'a'),
            big('wiretap', 800_000),
            big('b__s', 400_000, 'b'),
            big('c__s', 10, 'c'),
         ],
         log,
      );
      expect(payload.scripts.map((d) => d.name)).toEqual([
         'a',
         'b',
      ]);
      expect(payload.skills.map((s) => s.name)).toEqual(['wiretap']);
      expect(leftOut(log)).toEqual([
         'skill b__s',
         'skill a__s',
         'skill c__s',
         'tool p__1',
      ]);
      expect(utf8Bytes(JSON.stringify(payload))).toBeLessThanOrEqual(900_000);
   });

   it('keeps a shipped skill that alone is over the bound, and returns the payload over the bound', () => {
      const log = vi.fn();
      const payload = buildRegistryPayload([], [big('wiretap', 950_000)], log);
      expect(payload.skills.map((s) => s.name)).toEqual(['wiretap']);
      expect(utf8Bytes(JSON.stringify(payload))).toBeGreaterThan(900_000);
      expect(log).not.toHaveBeenCalled();
   });
});

describe('buildRegistryPayload', () => {
   it('holds every definition when the payload fits', () => {
      const log = vi.fn();
      const definitions = [
         shipped('a'),
         plugin('p__1', 10),
      ];
      expect(buildRegistryPayload(definitions, [], log)).toEqual({
         apiVersion: 1,
         scripts: definitions,
         skills: [],
      });
      expect(log).not.toHaveBeenCalled();
   });

   it('leaves out the most recently registered of equal-size plugin definitions first, until the payload fits', () => {
      const log = vi.fn();
      const definitions = [
         shipped('a'),
         plugin('p__1', 400_000),
         plugin('p__2', 400_000),
         plugin('p__3', 400_000),
      ];
      expect(buildRegistryPayload(definitions, [], log).scripts.map((d) => d.name)).toEqual([
         'a',
         'p__1',
         'p__2',
      ]);
      expect(log.mock.calls).toEqual([
         [
            'Wiretap | registry push left out plugin tool "p__3": the registry message would exceed 900000 bytes ' +
               '(the sidecar\'s Socket.IO message bound is 1000000 bytes)',
         ],
      ]);
   });

   it('leaves out one large plugin definition registered first and keeps the later small ones', () => {
      const log = vi.fn();
      const definitions = [
         plugin('p__1', 500_000),
         shipped('a', 450_000),
         plugin('p__2', 10),
         plugin('p__3', 10),
      ];
      expect(buildRegistryPayload(definitions, [], log).scripts.map((d) => d.name)).toEqual([
         'a',
         'p__2',
         'p__3',
      ]);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0][0]).toContain('"p__1"');
   });

   it('leaves out the largest plugin definitions first, logs them in that order, and keeps registration order', () => {
      const log = vi.fn();
      const definitions = [
         shipped('a'),
         plugin('p__1', 400_000),
         plugin('p__2', 500_000),
         plugin('p__3', 100_000),
         plugin('p__4', 450_000),
         shipped('b'),
      ];
      expect(buildRegistryPayload(definitions, [], log).scripts.map((d) => d.name)).toEqual([
         'a',
         'p__1',
         'p__3',
         'b',
      ]);
      expect(log.mock.calls.map(([line]) => line.match(/"(p__\d)"/)[1])).toEqual([
         'p__2',
         'p__4',
      ]);
   });

   it('always keeps shipped definitions', () => {
      const definitions = [
         shipped('a', 950_000),
         plugin('p__1', 10),
      ];
      expect(buildRegistryPayload(definitions, [], () => undefined).scripts.map((d) => d.name)).toEqual(['a']);
   });
});
