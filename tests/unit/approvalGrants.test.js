import { describe, it, expect } from 'vitest';
import { createGrantStore } from '~/bridge/approvals/grants.js';

describe('grant store', () => {
   it('covers a key for the granting connection only, until the grant lapses', () => {
      let clock = 1000;
      const grants = createGrantStore({ now: () => clock });
      grants.grant('A'.repeat(22), ['maps.delete'], clock + 300000);
      expect(grants.covers('A'.repeat(22), 'maps.delete')).toBe(true);
      expect(grants.covers('B'.repeat(22), 'maps.delete')).toBe(false);
      expect(grants.covers('A'.repeat(22), 'maps.change')).toBe(false);
      clock += 300000;
      expect(grants.covers('A'.repeat(22), 'maps.delete')).toBe(false);
   });

   it('grants nothing to a call with no connection key', () => {
      const grants = createGrantStore();
      grants.grant(undefined, ['world.change'], Date.now() + 300000);
      expect(grants.covers(undefined, 'world.change')).toBe(false);
   });

   it('reports coversAll only when every key is covered and the list is not empty', () => {
      const grants = createGrantStore({ now: () => 0 });
      grants.grant('A'.repeat(22), ['maps.delete', 'maps.change'], 10);
      expect(grants.coversAll('A'.repeat(22), ['maps.delete', 'maps.change'])).toBe(true);
      expect(grants.coversAll('A'.repeat(22), ['maps.delete', 'world.change'])).toBe(false);
      expect(grants.coversAll('A'.repeat(22), [])).toBe(false);
   });
});
