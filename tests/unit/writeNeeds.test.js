import { describe, it, expect } from 'vitest';
import { createNeedList, needKey, needOf, summarizeNeeds } from '~/bridge/approvals/needs.js';

/**
 * Build a need record without a document.
 * @param {string} area - The write area.
 * @param {string} action - The write action.
 * @param {string} uuid - The document UUID.
 * @param {object} [extra] - Fields to override.
 * @returns {object} A need record with no container.
 */
function need(area, action, uuid, extra = {}) {
   return { area, action, uuid, documentName: 'Wall', name: uuid, container: null, ...extra };
}

describe('need list', () => {
   it('keeps one need per key and uuid, and signs the list independent of order', () => {
      const list = createNeedList();
      list.add(need('maps', 'delete', 'a'));
      list.add(need('maps', 'delete', 'a'));
      expect(list.size).toBe(1);
      list.add(need('world', 'change', 'b'));
      const reversed = createNeedList();
      reversed.add(need('world', 'change', 'b'));
      reversed.add(need('maps', 'delete', 'a'));
      expect(list.signature()).toBe(reversed.signature());
      expect(list.signature()).toBe('maps.delete|a\nworld.change|b');
      expect(list.keys()).toEqual([
         'maps.delete',
         'world.change',
      ]);
      expect(list.list().map((entry) => entry.uuid)).toEqual([
         'a',
         'b',
      ]);
   });

   it('keeps the same uuid under a different action as a separate need', () => {
      const list = createNeedList();
      list.add(need('world', 'change', 'a'));
      list.add(need('world', 'delete', 'a'));
      expect(list.size).toBe(2);
   });
});

describe('summarizeNeeds', () => {
   it('summarizes per area then action, with five names, the rest counted, and three containers', () => {
      const needs = [need('world', 'change', 'actor', { documentName: 'Actor', name: 'Hero' })];
      for (let index = 0; index < 7; index += 1) {
         needs.push(need('maps', 'delete', `w${index}`, { name: `Wall ${index}`, container: 'Farm' }));
      }
      needs.push(need('maps', 'delete', 'x', { documentName: 'Light', container: 'Mill' }));
      const rows = summarizeNeeds([...needs].reverse());
      expect(rows.map((row) => needKey(row.area, row.action))).toEqual([
         'world.change',
         'maps.delete',
      ]);
      const [, maps] = rows;
      expect(maps.count).toBe(8);
      expect(maps.types).toEqual([
         'Light',
         'Wall',
      ]);
      expect(maps.names).toHaveLength(5);
      expect(maps.more).toBe(3);
      expect(maps.containers).toEqual([
         'Mill',
         'Farm',
      ]);
   });

   it('lists at most three containers', () => {
      const needs = ['A', 'B', 'C', 'D'].map((name) => need('maps', 'change', name, { container: name }));
      expect(summarizeNeeds(needs)[0].containers).toEqual([
         'A',
         'B',
         'C',
      ]);
   });
});

describe('needOf', () => {
   it('names an unnamed document by class and id', () => {
      expect(needOf({ documentName: 'Wall', id: 'abc', uuid: 'Scene.s.Wall.abc' }, 'maps', 'delete').name)
         .toBe('Wall abc');
   });

   it('uses the key of a keyed document and cuts a long name to 64 bytes', () => {
      expect(needOf({ documentName: 'Setting', key: 'core.x', id: 'i', uuid: 'u' }, 'world', 'change').name)
         .toBe('core.x');
      const { name } = needOf({ documentName: 'Actor', name: 'x'.repeat(100), id: 'i', uuid: 'u' }, 'world', 'change');
      expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(64);
      expect(name.startsWith('xxxxxxxx')).toBe(true);
   });
});
