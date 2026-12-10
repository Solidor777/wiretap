/**
 * The definition of the `update_matching` script. It imports only through relative paths so a script run by `tsx`
 * (the manual context measurement, through the test fixtures) can load it without the build aliases. Its list
 * arguments declare no `maxItems`: the tool is in `UNCAPPED_LIST_TOOLS` of `shared/schemaValidate.js`.
 */

import { getBudget } from '../../../shared/budgets.js';
import { REASON_MAX_CHARS } from '../../../shared/writePermissions.js';

/**
 * The largest `timeoutMs`, the bound `execute_macro` uses: the sidecar waits `timeoutMs` + 2 s for the reply
 * (`server/endpoints.ts`), and that delay must fit a timer, which Node and browsers store as a signed 32-bit integer of
 * milliseconds; a longer one fires at once (Node `setTimeout` docs; MDN, "setTimeout(): Maximum delay value").
 * @type {number}
 */
const MATCH_TIMEOUT_MAX_MS = 2 ** 31 - 1 - 2000;

/**
 * The `update_matching` definition. It takes the `search_documents` arguments that pick documents (no paging, no
 * fields), the changes to make to every match as field paths with JSON text values, `dryRun` and `reason`.
 * `timeoutMs` is the shared time-limit argument the `callTool` dispatcher and the sidecar both read; absent, the limit
 * is 8 s, which an edit of many documents can pass.
 * @type {import('$shared/scripts.js').ScriptDefinition}
 */
export const updateMatchingDefinition = {
   name: 'update_matching',
   version: '1.0.0',
   description: 'Change every document a search matches (at most 1,000); dry-run first; one GM approval.',
   inputSchema: {
      type: 'object',
      properties: {
         documentName: { type: 'string' },
         type: { type: 'string' },
         query: { type: 'string' },
         filters: {
            type: 'array',
            items: { type: 'string' },
         },
         pack: { type: 'string' },
         parentUuid: { type: 'string' },
         parentType: { type: 'string' },
         sort: {
            type: 'object',
            properties: {
               path: { type: 'string' },
               direction: {
                  type: 'string',
                  enum: [
                     'asc',
                     'desc',
                  ],
               },
            },
            required: ['path'],
            additionalProperties: false,
         },
         changes: {
            type: 'array',
            minItems: 1,
            items: {
               type: 'object',
               properties: {
                  path: { type: 'string' },
                  op: {
                     type: 'string',
                     enum: [
                        '=',
                        '+=',
                        '*=',
                     ],
                  },
                  value: { type: 'string' },
               },
               required: [
                  'path',
                  'value',
               ],
               additionalProperties: false,
            },
         },
         dryRun: { type: 'boolean' },
         reason: {
            type: 'string',
            maxLength: REASON_MAX_CHARS,
         },
         timeoutMs: {
            type: 'integer',
            minimum: 1,
            maximum: MATCH_TIMEOUT_MAX_MS,
         },
      },
      required: [
         'documentName',
         'changes',
      ],
      additionalProperties: false,
   },
   result: { budgetBytes: getBudget('ACK_BATCH_MAX_BYTES').value },
   requires: 'api',
   mutates: true,
   strictNested: true,
};
