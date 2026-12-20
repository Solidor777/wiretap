/**
 * The definition of the `edit_conditions` script and the conditions schema it shares with `edit_tokens`. They import
 * only through relative paths so a script run by `tsx` (the manual context measurement, through the test fixtures) can
 * load them without the build aliases. No list declares `maxItems`: the shared conditions lists `on` and `off` declare
 * none, so the item guideline would warn on the tool whatever `actors` declared, and the tool is in
 * `UNCAPPED_LIST_TOOLS` of `shared/schemaValidate.js`, so a size past a best practice only warns.
 */

import { getBudget } from '../../../shared/budgets.js';
import { REASON_MAX_CHARS } from '../../../shared/writePermissions.js';

/**
 * A list of condition ids: keys of `CONFIG.statusEffects`.
 * @type {object}
 */
const CONDITION_LIST_SCHEMA = {
   type: 'array',
   items: { type: 'string' },
};

/**
 * The condition ids a call turns on and off. `edit_tokens` lists this same object, so both tools take one shape.
 * @type {object}
 */
export const CONDITION_CHANGES_SCHEMA = {
   type: 'object',
   properties: {
      on: CONDITION_LIST_SCHEMA,
      off: CONDITION_LIST_SCHEMA,
   },
   additionalProperties: false,
};

/**
 * The `edit_conditions` definition. Each entry of `actors` is the uuid of an Actor or of a Token, whose actor the
 * conditions are turned on or off for, and the whole call asks for one GM approval. Write permissions are judged inside
 * the core operation, so the script declares no gate; it stays destructive, since turning a condition off deletes
 * effects.
 * @type {import('$shared/scripts.js').ScriptDefinition}
 */
export const editConditionsDefinition = {
   name: 'edit_conditions',
   version: '1.0.0',
   description: 'Turn conditions on or off for actors, by actor or token uuid, with one GM approval.',
   inputSchema: {
      type: 'object',
      properties: {
         actors: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
         },
         conditions: CONDITION_CHANGES_SCHEMA,
         reason: {
            type: 'string',
            maxLength: REASON_MAX_CHARS,
         },
      },
      required: [
         'actors',
         'conditions',
      ],
      additionalProperties: false,
   },
   result: { budgetBytes: getBudget('ACK_BATCH_MAX_BYTES').value },
   requires: 'api',
   mutates: true,
   strictNested: true,
};
