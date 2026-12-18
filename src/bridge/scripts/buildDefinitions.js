/**
 * The definitions of the scene building scripts `place_tokens`, `edit_tokens` and `place_tiles`. They import only
 * through relative paths so a script run by `tsx` (the manual context measurement, through the test fixtures) can load
 * them without the build aliases. Nested arguments are typed schema fields checked with `strictNested`, and no list
 * declares `maxItems`: these tools are in `UNCAPPED_LIST_TOOLS` of `shared/schemaValidate.js`, so a size past a
 * best practice only warns. Points are scene pixels; `scene` is a world scene id and `level` a level id.
 */

import { getBudget } from '../../../shared/budgets.js';
import { REASON_MAX_CHARS } from '../../../shared/writePermissions.js';

/**
 * A point in scene pixels, both coordinates required.
 * @type {object}
 */
const POINT_SCHEMA = {
   type: 'object',
   properties: {
      x: { type: 'number' },
      y: { type: 'number' },
   },
   required: [
      'x',
      'y',
   ],
   additionalProperties: false,
};

/**
 * A list of points in scene pixels: token top-left points as Foundry stores `x` and `y`.
 * @type {object}
 */
const POSITIONS_SCHEMA = {
   type: 'array',
   items: POINT_SCHEMA,
};

/**
 * A list of condition ids.
 * @type {object}
 */
const CONDITIONS_SCHEMA = {
   type: 'array',
   items: { type: 'string' },
};

/**
 * A list of document values to set: each a field path and its value as JSON text, since a free document value has no
 * typed schema.
 * @type {object}
 */
const VALUES_SCHEMA = {
   type: 'array',
   items: {
      type: 'object',
      properties: {
         path: { type: 'string' },
         value: { type: 'string' },
      },
      required: [
         'path',
         'value',
      ],
      additionalProperties: false,
   },
};

/**
 * The `place_tokens` definition. Each group places `count` tokens of one actor (default 1), spread around `at` to
 * reachable free spaces or set at the exact `positions`. Write permissions are judged inside the core operation, so the
 * script declares no gate.
 * @type {import('$shared/scripts.js').ScriptDefinition}
 */
export const placeTokensDefinition = {
   name: 'place_tokens',
   version: '1.0.0',
   description:
      'Place tokens of actors on a scene level: spread around a point to reachable free spaces, or at exact points.',
   inputSchema: {
      type: 'object',
      properties: {
         scene: { type: 'string' },
         level: { type: 'string' },
         groups: {
            type: 'array',
            minItems: 1,
            items: {
               type: 'object',
               properties: {
                  actor: { type: 'string' },
                  count: {
                     type: 'integer',
                     minimum: 1,
                  },
                  at: POINT_SCHEMA,
                  positions: POSITIONS_SCHEMA,
                  hidden: { type: 'boolean' },
                  conditions: CONDITIONS_SCHEMA,
                  values: VALUES_SCHEMA,
                  name: { type: 'string' },
                  combat: { type: 'boolean' },
               },
               required: ['actor'],
               additionalProperties: false,
            },
         },
      },
      required: [
         'scene',
         'groups',
      ],
      additionalProperties: false,
   },
   result: { budgetBytes: getBudget('ACK_BATCH_MAX_BYTES').value },
   requires: 'api',
   mutates: true,
   destructive: false,
   strictNested: true,
};

/**
 * The `edit_tokens` definition. `tokens` holds token ids or view numbers (`t3`), `filter` picks tokens by name, actor
 * or visibility, and every change asks for one GM approval for the whole call.
 * @type {import('$shared/scripts.js').ScriptDefinition}
 */
export const editTokensDefinition = {
   name: 'edit_tokens',
   version: '1.0.0',
   description: 'Change tokens on a scene level (move, hide, conditions, values, name, combat) with one GM approval.',
   inputSchema: {
      type: 'object',
      properties: {
         scene: { type: 'string' },
         level: { type: 'string' },
         tokens: {
            type: 'array',
            items: { type: 'string' },
         },
         filter: {
            type: 'object',
            properties: {
               name: { type: 'string' },
               actor: { type: 'string' },
               hidden: { type: 'boolean' },
            },
            additionalProperties: false,
         },
         move: {
            type: 'object',
            properties: {
               at: POINT_SCHEMA,
               positions: POSITIONS_SCHEMA,
               level: { type: 'string' },
            },
            additionalProperties: false,
         },
         hidden: { type: 'boolean' },
         conditions: {
            type: 'object',
            properties: {
               on: CONDITIONS_SCHEMA,
               off: CONDITIONS_SCHEMA,
            },
            additionalProperties: false,
         },
         values: VALUES_SCHEMA,
         name: { type: 'string' },
         combat: {
            type: 'string',
            enum: [
               'add',
               'remove',
            ],
         },
         reason: {
            type: 'string',
            maxLength: REASON_MAX_CHARS,
         },
      },
      required: ['scene'],
      additionalProperties: false,
   },
   result: { budgetBytes: getBudget('ACK_BATCH_MAX_BYTES').value },
   requires: 'api',
   mutates: true,
   strictNested: true,
};

/**
 * The `place_tiles` definition. Each tile's image is a path in the Foundry data or an address on the world's S3
 * storage; its size comes from `spaces`, `pixelsPerSpace` or `width` and `height` in pixels, and it is placed at
 * `at` (by `anchor`, default center) or beside the tile `next.tile` names (a tile id or view number such as `i2`).
 * @type {import('$shared/scripts.js').ScriptDefinition}
 */
export const placeTilesDefinition = {
   name: 'place_tiles',
   version: '1.0.0',
   description: 'Place tiles from images in the Foundry data or the world\'s S3 storage on a scene level, sized by '
      + 'spaces, pixels per space or pixels.',
   inputSchema: {
      type: 'object',
      properties: {
         scene: { type: 'string' },
         level: { type: 'string' },
         tiles: {
            type: 'array',
            minItems: 1,
            items: {
               type: 'object',
               properties: {
                  src: { type: 'string' },
                  at: POINT_SCHEMA,
                  anchor: {
                     type: 'string',
                     enum: [
                        'center',
                        'topLeft',
                     ],
                  },
                  next: {
                     type: 'object',
                     properties: {
                        tile: { type: 'string' },
                        side: {
                           type: 'string',
                           enum: [
                              'left',
                              'right',
                              'top',
                              'bottom',
                           ],
                        },
                     },
                     required: [
                        'tile',
                        'side',
                     ],
                     additionalProperties: false,
                  },
                  spaces: {
                     type: 'number',
                     minimum: 0.01,
                  },
                  pixelsPerSpace: {
                     type: 'number',
                     minimum: 0.01,
                  },
                  width: {
                     type: 'integer',
                     minimum: 1,
                  },
                  height: {
                     type: 'integer',
                     minimum: 1,
                  },
                  rotation: { type: 'number' },
                  hidden: { type: 'boolean' },
                  layer: {
                     type: 'string',
                     enum: [
                        'ground',
                        'overhead',
                     ],
                  },
                  occlusion: {
                     type: 'string',
                     enum: [
                        'fade',
                        'radial',
                        'vision',
                        'none',
                     ],
                  },
               },
               required: ['src'],
               additionalProperties: false,
            },
         },
      },
      required: [
         'scene',
         'tiles',
      ],
      additionalProperties: false,
   },
   result: { budgetBytes: getBudget('ACK_BATCH_MAX_BYTES').value },
   requires: 'api',
   mutates: true,
   destructive: false,
   strictNested: true,
};
