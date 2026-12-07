import { describe, it, expect } from 'vitest';
import { SHIPPED_SCRIPTS } from '~/bridge/scripts/index.js';

describe('SHIPPED_SCRIPTS', () => {
   it('ships the four new tools with their route and mutation flags', () => {
      /** @type {Record<string, import('$shared/scripts.js').ScriptDefinition>} Each shipped definition by tool name. */
      const byName = Object.fromEntries(SHIPPED_SCRIPTS.map((entry) => [
         entry.definition.name,
         entry.definition,
      ]));
      expect(byName.browse_files).toMatchObject({
         requires: 'api',
         mutates: false,
      });
      expect(byName.find_files).toMatchObject({
         requires: 'api',
         mutates: false,
      });
      expect(byName.view_scene).toMatchObject({
         requires: 'dom',
         mutates: false,
      });
      expect(byName.reset_fog).toMatchObject({
         requires: 'api',
         mutates: true,
      });
   });
});
