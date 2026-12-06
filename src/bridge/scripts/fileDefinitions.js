/**
 * The definitions of the file scripts `browse_files` and `find_files`, which read folder listings of Foundry user
 * data. They import only through relative paths so a script run by `tsx` (the manual context measurement, through the
 * test fixtures) can load them without the build aliases.
 */

import { getBudget } from '../../../shared/budgets.js';

/**
 * The file kinds an agent can filter by; `any` lists every file.
 * @type {string[]}
 */
export const FILE_KINDS = [
   'image',
   'audio',
   'video',
   'any',
];

/**
 * The `path` argument: a folder of Foundry user data, the root when left out.
 * @type {{ type: string, maxLength: number }}
 */
const PATH_ARGUMENT = {
   type: 'string',
   maxLength: 1000,
};

/**
 * The `kind` argument: the file kind to list, every file when left out.
 * @type {{ type: string, enum: string[] }}
 */
const KIND_ARGUMENT = {
   type: 'string',
   enum: FILE_KINDS,
};

/**
 * The `limit` argument: rows per result, `SEARCH_DEFAULT_LIMIT` when left out.
 * @type {{ type: string, minimum: number, maximum: number }}
 */
const LIMIT_ARGUMENT = {
   type: 'integer',
   minimum: 1,
   maximum: getBudget('SEARCH_MAX_LIMIT').value,
};

/**
 * The `browse_files` definition. It reads and changes nothing but the folder listing, so it declares no `gate`.
 * @type {import('$shared/scripts.js').ScriptDefinition}
 */
export const browseFilesDefinition = {
   name: 'browse_files',
   version: '1.0.0',
   description: 'List one folder of Foundry user data: subfolder and file names. Page with cursor.',
   inputSchema: {
      type: 'object',
      properties: {
         path: PATH_ARGUMENT,
         kind: KIND_ARGUMENT,
         limit: LIMIT_ARGUMENT,
         cursor: {
            type: 'string',
            maxLength: 200,
         },
      },
      additionalProperties: false,
   },
   result: { budgetBytes: getBudget('SEARCH_PAGE_MAX_BYTES').value },
   requires: 'api',
   mutates: false,
};

/**
 * The `find_files` definition. Like `browse_files`, it declares no `gate`.
 * @type {import('$shared/scripts.js').ScriptDefinition}
 */
export const findFilesDefinition = {
   name: 'find_files',
   version: '1.0.0',
   description:
      'Find files by name under a user-data folder and its subfolders. name: text or /regex/. Returns full paths.',
   inputSchema: {
      type: 'object',
      properties: {
         path: PATH_ARGUMENT,
         name: {
            type: 'string',
            minLength: 1,
            maxLength: 200,
         },
         kind: KIND_ARGUMENT,
         limit: LIMIT_ARGUMENT,
      },
      required: ['name'],
      additionalProperties: false,
   },
   result: { budgetBytes: getBudget('SEARCH_PAGE_MAX_BYTES').value },
   requires: 'api',
   mutates: false,
};
