/**
 * The definition of the fog script `reset_fog`. It imports only through relative paths so a script run by `tsx` (the
 * manual context measurement, through the test fixtures) can load it without the build aliases.
 */

import { getBudget } from '../../../shared/budgets.js';

/**
 * The `reset_fog` definition. It declares no `gate`: the handler asks under the `mapDeletes` write permission, since
 * explored areas cannot be restored.
 * @type {import('$shared/scripts.js').ScriptDefinition}
 */
export const resetFogDefinition = {
   name: 'reset_fog',
   version: '1.0.0',
   description: 'Reset a scene\'s fog of war for every user. Asks the GM as a map delete; explored areas cannot be '
      + 'restored.',
   inputSchema: {
      type: 'object',
      properties: {
         scene: {
            type: 'string',
            maxLength: 100,
         },
         reason: {
            type: 'string',
            maxLength: 500,
         },
      },
      required: ['scene'],
      additionalProperties: false,
   },
   result: { budgetBytes: getBudget('ACK_MAX_BYTES').value },
   requires: 'api',
   mutates: true,
};
