/**
 * The definition of the view script `view_scene`. It imports nothing, so a script run by `tsx` (the manual context
 * measurement, through the test fixtures) can load it without the build aliases.
 */

/** @type {number} The most bytes of the serialized text part of a scene view; the legend is cut to fit it. */
export const VIEW_TEXT_MAX_BYTES = 4000;

/**
 * The `view_scene` definition. It needs a DOM to draw on, so it routes to an agent endpoint with a DOM, else to a
 * human GM tab.
 * @type {import('$shared/scripts.js').ScriptDefinition}
 */
export const viewSceneDefinition = {
   name: 'view_scene',
   version: '1.0.0',
   description: 'Draw one scene level as a PNG with numbered walls, tokens, tiles and lights and a coordinate lattice.',
   inputSchema: {
      type: 'object',
      properties: {
         scene: {
            type: 'string',
            maxLength: 100,
         },
         level: {
            type: 'string',
            maxLength: 100,
         },
         area: {
            type: 'string',
            enum: [
               'whole',
               'nw',
               'ne',
               'sw',
               'se',
            ],
         },
         region: {
            type: 'array',
            minItems: 4,
            maxItems: 4,
            items: { type: 'number' },
         },
         overlays: {
            type: 'array',
            maxItems: 4,
            items: {
               type: 'string',
               enum: [
                  'walls',
                  'tokens',
                  'tiles',
                  'lights',
               ],
            },
         },
         tiles: {
            type: 'string',
            enum: [
               'all',
               'ground',
               'none',
            ],
         },
      },
      additionalProperties: false,
   },
   result: { budgetBytes: VIEW_TEXT_MAX_BYTES },
   requires: 'dom',
   mutates: false,
};
