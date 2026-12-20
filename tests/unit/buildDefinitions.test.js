import { describe, it, expect } from 'vitest';
import { compileSchema } from '../../shared/schemaValidate.js';
import {
   editTokensDefinition,
   placeTilesDefinition,
   placeTokensDefinition,
} from '../../src/bridge/scripts/buildDefinitions.js';
import {
   CONDITION_CHANGES_SCHEMA,
   editConditionsDefinition,
} from '../../src/bridge/scripts/conditionDefinitions.js';
import { updateMatchingDefinition } from '../../src/bridge/scripts/matchDefinitions.js';

/** @type {object[]} The four scene building and bulk edit definitions. */
const DEFINITIONS = [
   placeTokensDefinition,
   editTokensDefinition,
   placeTilesDefinition,
   updateMatchingDefinition,
];

/**
 * Collect the path of every object node of a schema that does not declare `additionalProperties: false`.
 * @param {unknown} node - A JSON Schema node.
 * @param {string} path - The dotted path of the node, for the assertion label.
 * @returns {string[]} The paths of the open object nodes.
 */
function openObjects(node, path) {
   if (typeof node !== 'object' || node === null) {
      return [];
   }
   /** @type {Record<string, any>} The node as a record. */
   const record = /** @type {Record<string, any>} */ (node);
   if (record.type === 'array') {
      return openObjects(record.items, `${path}[]`);
   }
   if (record.type !== 'object') {
      return [];
   }
   return [
      ...(record.additionalProperties === false ? [] : [path]),
      ...Object.entries(record.properties ?? {}).flatMap(([key, child]) => openObjects(child, `${path}.${key}`)),
   ];
}

describe('the scene building and bulk edit definitions', () => {
   it('declares the four tools as mutating api scripts with the 4,000 B batch ack budget', () => {
      expect(DEFINITIONS.map((definition) => definition.name)).toEqual([
         'place_tokens',
         'edit_tokens',
         'place_tiles',
         'update_matching',
      ]);
      for (const definition of DEFINITIONS) {
         expect(definition, definition.name).toMatchObject({
            version: '1.0.0',
            mutates: true,
            requires: 'api',
            strictNested: true,
            result: { budgetBytes: 4000 },
         });
         expect(definition.gate, definition.name).toBeUndefined();
      }
   });

   it('closes every object of the four schemas with additionalProperties false', () => {
      for (const definition of DEFINITIONS) {
         expect(openObjects(definition.inputSchema, definition.name)).toEqual([]);
      }
   });

   it('place_tokens takes scene, level and groups of actor, count, at or positions, hidden, conditions, values, ' +
      'name, combat', () => {
      /** @type {Record<string, any>} The top-level argument schemas. */
      const properties = placeTokensDefinition.inputSchema.properties;
      expect(Object.keys(properties)).toEqual([
         'scene',
         'level',
         'groups',
      ]);
      expect(placeTokensDefinition.inputSchema.required).toEqual([
         'scene',
         'groups',
      ]);
      expect(properties.groups.minItems).toBe(1);
      /** @type {Record<string, any>} The argument schemas of one group. */
      const group = properties.groups.items.properties;
      expect(Object.keys(group)).toEqual([
         'actor',
         'count',
         'at',
         'positions',
         'hidden',
         'conditions',
         'values',
         'name',
         'combat',
      ]);
      expect(properties.groups.items.required).toEqual(['actor']);
      expect(group.count).toMatchObject({
         type: 'integer',
         minimum: 1,
      });
      expect(group.at.required).toEqual([
         'x',
         'y',
      ]);
      expect(group.positions.items.required).toEqual([
         'x',
         'y',
      ]);
      expect(group.values.items.properties.value.type).toBe('string');
   });

   it('edit_tokens offers combat add or remove and a reason', () => {
      /** @type {Record<string, any>} The top-level argument schemas. */
      const properties = editTokensDefinition.inputSchema.properties;
      expect(Object.keys(properties)).toEqual([
         'scene',
         'level',
         'tokens',
         'filter',
         'move',
         'hidden',
         'conditions',
         'values',
         'name',
         'combat',
         'reason',
      ]);
      expect(editTokensDefinition.inputSchema.required).toEqual(['scene']);
      expect(properties.combat.enum).toEqual([
         'add',
         'remove',
      ]);
      expect(properties.reason).toMatchObject({
         type: 'string',
         maxLength: 500,
      });
      expect(Object.keys(properties.filter.properties)).toEqual([
         'name',
         'actor',
         'hidden',
      ]);
      expect(Object.keys(properties.move.properties)).toEqual([
         'at',
         'positions',
         'level',
      ]);
      expect(Object.keys(properties.conditions.properties)).toEqual([
         'on',
         'off',
      ]);
   });

   it('edit_conditions shares the conditions schema with edit_tokens', () => {
      expect(editConditionsDefinition.inputSchema.properties.conditions).toBe(CONDITION_CHANGES_SCHEMA);
      expect(editTokensDefinition.inputSchema.properties.conditions).toBe(CONDITION_CHANGES_SCHEMA);
      expect(editConditionsDefinition).toMatchObject({
         name: 'edit_conditions',
         version: '1.0.0',
         requires: 'api',
         mutates: true,
         strictNested: true,
         result: { budgetBytes: 4000 },
      });
      expect(editConditionsDefinition.gate).toBeUndefined();
      expect(editConditionsDefinition.destructive).toBeUndefined();
      expect(editConditionsDefinition.inputSchema.required).toEqual([
         'actors',
         'conditions',
      ]);
      /** @type {Record<string, any>} The top-level argument schemas. */
      const properties = editConditionsDefinition.inputSchema.properties;
      expect(properties.actors.minItems).toBe(1);
      expect(properties.actors.maxItems).toBeUndefined();
      expect(properties.reason.maxLength).toBe(500);
      expect(openObjects(editConditionsDefinition.inputSchema, 'args')).toEqual([]);
   });

   it('place_tiles offers the anchors, sides, layers and occlusion modes', () => {
      /** @type {Record<string, any>} The argument schemas of one tile. */
      const tile = placeTilesDefinition.inputSchema.properties.tiles.items.properties;
      expect(placeTilesDefinition.inputSchema.required).toEqual([
         'scene',
         'tiles',
      ]);
      expect(placeTilesDefinition.inputSchema.properties.tiles.minItems).toBe(1);
      expect(Object.keys(tile)).toEqual([
         'src',
         'at',
         'anchor',
         'next',
         'spaces',
         'pixelsPerSpace',
         'width',
         'height',
         'rotation',
         'hidden',
         'layer',
         'occlusion',
      ]);
      expect(tile.anchor.enum).toEqual([
         'center',
         'topLeft',
      ]);
      expect(tile.next.properties.side.enum).toEqual([
         'left',
         'right',
         'top',
         'bottom',
      ]);
      expect(tile.layer.enum).toEqual([
         'ground',
         'overhead',
      ]);
      expect(tile.occlusion.enum).toEqual([
         'fade',
         'radial',
         'vision',
         'none',
      ]);
      expect(tile.spaces).toMatchObject({
         type: 'number',
         minimum: 0.01,
      });
      expect(tile.pixelsPerSpace).toMatchObject({
         type: 'number',
         minimum: 0.01,
      });
      expect(tile.width).toMatchObject({
         type: 'integer',
         minimum: 1,
      });
      expect(tile.height).toMatchObject({
         type: 'integer',
         minimum: 1,
      });
   });

   it('update_matching takes the search arguments without cursor or fields, the changes, dryRun and reason', () => {
      /** @type {Record<string, any>} The top-level argument schemas. */
      const properties = updateMatchingDefinition.inputSchema.properties;
      expect(properties.cursor).toBeUndefined();
      expect(properties.fields).toBeUndefined();
      expect(properties.limit).toBeUndefined();
      expect(Object.keys(properties).sort()).toEqual([
         'changes',
         'documentName',
         'dryRun',
         'filters',
         'pack',
         'parentType',
         'parentUuid',
         'query',
         'reason',
         'sort',
         'timeoutMs',
         'type',
      ]);
      expect(updateMatchingDefinition.inputSchema.required).toEqual([
         'documentName',
         'changes',
      ]);
      expect(properties.changes.minItems).toBe(1);
      expect(properties.changes.items.properties.op.enum).toEqual([
         '=',
         '+=',
         '*=',
      ]);
      expect(properties.changes.items.properties.value.type).toBe('string');
      expect(properties.sort.properties.direction.enum).toEqual([
         'asc',
         'desc',
      ]);
      expect(properties.sort.required).toEqual(['path']);
      expect(properties.reason).toMatchObject({
         type: 'string',
         maxLength: 500,
      });
   });

   it('update_matching declares the shared timeoutMs argument with the execute_macro bounds', () => {
      expect(updateMatchingDefinition.inputSchema.properties.timeoutMs).toEqual({
         type: 'integer',
         minimum: 1,
         maximum: 2 ** 31 - 1 - 2000,
      });
   });

   it('every new definition compiles with no error', () => {
      for (const definition of DEFINITIONS) {
         /** @type {{ ok: boolean, reason?: string }} The compile outcome. */
         const compiled = compileSchema(definition.inputSchema, {
            strictNested: true,
            tool: definition.name,
         });
         expect(compiled.reason, definition.name).toBeUndefined();
         expect(compiled.ok, definition.name).toBe(true);
      }
   });

   it('accepts a minimal call of each tool and refuses an undeclared nested key', () => {
      /** @type {Array<[object, object, object]>} Each definition with a valid and an invalid argument object. */
      const cases = [
         [
            placeTokensDefinition,
            {
               scene: 'MOCKSCENE0000001',
               groups: [{ actor: 'Actor.MOCKACTOR0000001' }],
            },
            {
               scene: 'MOCKSCENE0000001',
               groups: [{
                  actor: 'Actor.MOCKACTOR0000001',
                  junk: 1,
               }],
            },
         ],
         [
            editTokensDefinition,
            {
               scene: 'MOCKSCENE0000001',
               tokens: ['t1'],
               hidden: true,
            },
            {
               scene: 'MOCKSCENE0000001',
               move: { junk: 1 },
            },
         ],
         [
            placeTilesDefinition,
            {
               scene: 'MOCKSCENE0000001',
               tiles: [{ src: 'mock-art/tiles/MOCK_TILE.webp' }],
            },
            {
               scene: 'MOCKSCENE0000001',
               tiles: [{
                  src: 'mock-art/tiles/MOCK_TILE.webp',
                  junk: 1,
               }],
            },
         ],
         [
            updateMatchingDefinition,
            {
               documentName: 'Actor',
               changes: [{
                  path: 'system.hp',
                  value: '5',
               }],
               dryRun: true,
            },
            {
               documentName: 'Actor',
               changes: [{
                  path: 'system.hp',
                  value: '5',
                  junk: 1,
               }],
            },
         ],
      ];
      for (const [definition, valid, invalid] of cases) {
         /** @type {{ validate: (value: unknown) => { ok: boolean } }} The compiled validator. */
         const compiled = compileSchema(definition.inputSchema, {
            strictNested: true,
            tool: definition.name,
         });
         expect(compiled.validate(valid).ok, definition.name).toBe(true);
         expect(compiled.validate(invalid).ok, definition.name).toBe(false);
      }
   });
});
