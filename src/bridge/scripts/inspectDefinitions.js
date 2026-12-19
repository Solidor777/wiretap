/**
 * The definition of the inspect script `inspect_element`. It imports nothing, so a script run by `tsx` (the manual
 * context measurement, through the test fixtures) can load it without the build aliases.
 */

/** @type {number} The most bytes of the serialized text part of an inspection; the child rows are cut to fit it. */
export const INSPECT_TEXT_MAX_BYTES = 4000;

/**
 * The `inspect_element` definition. It reads the page and may draw it, so it routes to an agent endpoint with a DOM,
 * else to a human GM tab.
 * @type {import('$shared/scripts.js').ScriptDefinition}
 */
export const inspectElementDefinition = {
   name: 'inspect_element',
   version: '1.0.0',
   description:
      'Inspect a page element by CSS selector or window title: box, why hidden or cut, styles and the rule behind ' +
      'each; optional PNG.',
   inputSchema: {
      type: 'object',
      properties: {
         selector: {
            type: 'string',
            minLength: 1,
            maxLength: 500,
         },
         window: {
            type: 'string',
            minLength: 1,
            maxLength: 200,
         },
         match: {
            type: 'integer',
            minimum: 1,
         },
         depth: {
            type: 'integer',
            minimum: 0,
            maximum: 3,
         },
         picture: { type: 'boolean' },
         method: {
            type: 'string',
            enum: [
               'auto',
               'exact',
               'redrawn',
            ],
         },
      },
      additionalProperties: false,
   },
   result: { budgetBytes: INSPECT_TEXT_MAX_BYTES },
   requires: 'dom',
   mutates: false,
};
