import { describe, it, expect } from 'vitest';
import { SHIPPED_SCRIPTS } from '~/bridge/scripts/index.js';

describe('SHIPPED_SCRIPTS', () => {
   it('ships the file, view and fog tools with their route and mutation flags', () => {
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
      expect(byName.inspect_element).toMatchObject({
         requires: 'dom',
         mutates: false,
      });
      expect(byName.reset_fog).toMatchObject({
         requires: 'api',
         mutates: true,
      });
   });

   it('declares destructive: false on exactly create_documents, create_pack, place_tiles and roll', () => {
      const flagged = SHIPPED_SCRIPTS.filter((entry) => entry.definition.destructive === false)
         .map((entry) => entry.definition.name).sort();
      expect(flagged).toEqual([
         'create_documents',
         'create_pack',
         'place_tiles',
         'roll',
      ]);
   });

   it('ships place_tokens, edit_tokens, edit_conditions, place_tiles and update_matching as mutating api ' +
      'scripts', () => {
      /** @type {Record<string, import('$shared/scripts.js').ScriptDefinition>} Each shipped definition by tool name. */
      const byName = Object.fromEntries(SHIPPED_SCRIPTS.map((entry) => [
         entry.definition.name,
         entry.definition,
      ]));
      for (const name of [
         'place_tokens',
         'edit_tokens',
         'edit_conditions',
         'place_tiles',
         'update_matching',
      ]) {
         expect(byName[name], name).toMatchObject({
            requires: 'api',
            mutates: true,
         });
      }
   });
});
