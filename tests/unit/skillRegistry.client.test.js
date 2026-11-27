import { describe, it, expect, beforeEach } from 'vitest';
import { createSkillRegistry } from '~/bridge/skillRegistry.js';
import { skillEntry } from './scriptFixtures.js';

/** @type {string[]} The registry's log lines. */
let lines;

/** @type {ReturnType<typeof createSkillRegistry>} The registry under test. */
let registry;

beforeEach(() => {
   lines = [];
   registry = createSkillRegistry({ log: (line) => lines.push(line) });
});

describe('client skill registry', () => {
   it('registers a plugin skill and returns copies in registration order', () => {
      expect(registry.register(skillEntry(), 'plugin')).toEqual({
         ok: true,
         name: 'my-mod__guide',
      });
      const [stored] = registry.skills();
      expect(stored).toEqual(skillEntry());
      stored.files.length = 0;
      expect(registry.skills()[0].files).toHaveLength(1);
   });

   it('registers a shipped skill without a moduleId', () => {
      expect(registry.register({
         name: 'wiretap',
         files: skillEntry().files,
      }, 'shipped')).toEqual({
         ok: true,
         name: 'wiretap',
      });
      expect(Object.hasOwn(registry.skills()[0], 'moduleId')).toBe(false);
   });

   it('refuses a source mismatch, an invalid entry and a name repeated without case', () => {
      expect(registry.register(skillEntry(), 'shipped').reason).toBe('a shipped skill has no moduleId');
      expect(registry.register({
         name: 'wiretap',
         files: skillEntry().files,
      }, 'plugin').reason).toBe('a plugin skill needs its moduleId');
      expect(registry.register(skillEntry({ files: [] }), 'plugin').ok).toBe(false);
      registry.register(skillEntry(), 'plugin');
      expect(registry.register(skillEntry({
         moduleId: 'My-mod',
         name: 'My-mod__Guide',
      }), 'plugin').reason).toBe('name "My-mod__Guide" is already registered: choose another skill name');
      expect(lines.at(-1)).toBe('Wiretap | skill registry refused "My-mod__Guide": name "My-mod__Guide" is already '
         + 'registered: choose another skill name');
      expect(registry.skills()).toHaveLength(1);
   });

   it('tells listeners about accepted skills only and survives a throwing listener', () => {
      /** @type {string[]} One entry per call of the second listener. */
      const heard = [];
      registry.subscribe(() => {
         throw new Error('bad');
      });
      registry.subscribe(() => heard.push('x'));
      registry.register(skillEntry({ files: [] }), 'plugin');
      registry.register(skillEntry(), 'plugin');
      expect(heard).toEqual(['x']);
   });

   it('stops calling a listener once it unsubscribes', () => {
      /** @type {number} The listener's call count. */
      let count = 0;
      const unsubscribe = registry.subscribe(() => {
         count += 1;
      });
      unsubscribe();
      registry.register(skillEntry(), 'plugin');
      expect(count).toBe(0);
   });

   it('settles once every tracked registration has settled', async () => {
      /** @type {() => void} Resolves the tracked promise. */
      let release;
      registry.track(new Promise((resolve) => {
         release = resolve;
      }));
      /** @type {boolean} Whether settled() has resolved. */
      let done = false;
      const waiting = registry.settled().then(() => {
         done = true;
      });
      await Promise.resolve();
      expect(done).toBe(false);
      release();
      await waiting;
      expect(done).toBe(true);
      await expect(registry.settled()).resolves.toBeUndefined();
   });

   it('settles without rejecting when a tracked promise rejects', async () => {
      registry.track(Promise.reject(new Error('bad')));
      await expect(registry.settled()).resolves.toBeUndefined();
   });
});
