/**
 * Shared builders for tests of the script registry: a valid script definition, a registry payload and a skill entry.
 * Not a test file (vitest only collects `*.test.js`).
 */
import { compileSchema } from '../../shared/schemaValidate.js';
import { SCRIPT_API_VERSION, definitionBytes } from '../../shared/scripts.js';
import {
   editTokensDefinition,
   placeTilesDefinition,
   placeTokensDefinition,
} from '../../src/bridge/scripts/buildDefinitions.js';
import { editConditionsDefinition } from '../../src/bridge/scripts/conditionDefinitions.js';
import {
   batchDefinition,
   createDocumentsDefinition,
   deleteDocumentsDefinition,
   describeSchemaDefinition,
   getDocumentDefinition,
   listDocumentTypesDefinition,
   replaceDocumentDefinition,
   searchDocumentsDefinition,
   updateDocumentsDefinition,
} from '../../src/bridge/scripts/definitions.js';
import { drawTableDefinition, rollDefinition } from '../../src/bridge/scripts/diceDefinitions.js';
import { browseFilesDefinition, findFilesDefinition } from '../../src/bridge/scripts/fileDefinitions.js';
import { resetFogDefinition } from '../../src/bridge/scripts/fogDefinitions.js';
import { inspectElementDefinition } from '../../src/bridge/scripts/inspectDefinitions.js';
import { executeMacroDefinition } from '../../src/bridge/scripts/macroDefinitions.js';
import { updateMatchingDefinition } from '../../src/bridge/scripts/matchDefinitions.js';
import { createPackDefinition, deletePackDefinition } from '../../src/bridge/scripts/packDefinitions.js';
import { closeSheetDefinition, openSheetDefinition } from '../../src/bridge/scripts/sheetDefinitions.js';
import { viewSceneDefinition } from '../../src/bridge/scripts/viewDefinitions.js';

/**
 * Build a valid shipped script definition; fields in `overrides` replace the defaults.
 * @param {string} name - The tool name the script registers as.
 * @param {object} [overrides] - Fields replacing the defaults.
 * @returns {object} A script definition that passes every budget.
 */
export function script(name, overrides = {}) {
   return {
      name,
      version: '1.0.0',
      description: `The ${name} script.`,
      inputSchema: {
         type: 'object',
         properties: { text: { type: 'string' } },
         required: ['text'],
      },
      result: { budgetBytes: 2000 },
      requires: 'api',
      mutates: false,
      ...overrides,
   };
}

/**
 * Wrap script definitions in the `bridge:registry` payload, with an empty skill list unless `overrides` gives one.
 * @param {object[]} scripts - The script definitions to send.
 * @param {object} [overrides] - Payload fields replacing the defaults.
 * @returns {{ apiVersion: number, scripts: object[], skills: object[] }} The payload as the client emits it.
 */
export function registryPayload(scripts, overrides = {}) {
   return {
      apiVersion: SCRIPT_API_VERSION,
      scripts,
      skills: [],
      ...overrides,
   };
}

/**
 * Build a SKILL.md text with the frontmatter subset Wiretap reads and a one-line body.
 * @param {string} name - The frontmatter `name` value.
 * @param {string} [description] - The frontmatter `description` value.
 * @returns {string} The SKILL.md text.
 */
export function skillText(name, description = 'A test guide.') {
   return `---\nname: ${name}\ndescription: ${description}\n---\nBody.\n`;
}

/**
 * Build a valid plugin skill entry of module `my-mod` named `my-mod__guide`; fields in `overrides` replace the
 * defaults.
 * @param {object} [overrides] - Fields replacing the defaults.
 * @returns {{ moduleId: string, name: string, files: { path: string, text: string }[] }} The skill entry as the client
 * sends it.
 */
export function skillEntry(overrides = {}) {
   return {
      moduleId: 'my-mod',
      name: 'my-mod__guide',
      files: [
         {
            path: 'SKILL.md',
            text: skillText('guide'),
         },
      ],
      ...overrides,
   };
}

/**
 * Build the `create_documents` script exactly as the Foundry client ships it: a mutating api script whose result is
 * an acknowledgement within the batch budget. A copy of the shipped definition, so the budget tests judge the real
 * one.
 * @returns {object} The definition.
 */
export function createDocumentsScript() {
   return structuredClone(createDocumentsDefinition);
}

/**
 * Build `create_documents` arguments that create one Actor.
 * @param {string} [name] - The actor name; defaults to `Bob`.
 * @returns {{ documentName: string, data: string[] }} The arguments as an MCP client sends them.
 */
export function createDocumentsArgs(name = 'Bob') {
   return {
      documentName: 'Actor',
      data: [JSON.stringify({ name, type: 'npc' })],
   };
}

/**
 * Build every shipped script exactly as the Foundry client ships it. Copies of the shipped definitions, so the budget
 * tests judge the real ones.
 * @returns {object[]} The definitions, in the shipped order.
 */
export function shippedScripts() {
   return [
      listDocumentTypesDefinition,
      getDocumentDefinition,
      searchDocumentsDefinition,
      describeSchemaDefinition,
      createDocumentsDefinition,
      updateDocumentsDefinition,
      deleteDocumentsDefinition,
      replaceDocumentDefinition,
      batchDefinition,
      openSheetDefinition,
      closeSheetDefinition,
      rollDefinition,
      drawTableDefinition,
      executeMacroDefinition,
      createPackDefinition,
      deletePackDefinition,
      browseFilesDefinition,
      findFilesDefinition,
      viewSceneDefinition,
      resetFogDefinition,
      placeTokensDefinition,
      editTokensDefinition,
      editConditionsDefinition,
      placeTilesDefinition,
      updateMatchingDefinition,
      inspectElementDefinition,
   ].map((definition) => structuredClone(definition));
}

/**
 * Build a valid argument schema whose listed form (as the sidecar lists it) in a definition named `padded_script` with
 * a 20-character description is as close to, and never over, the given size.
 * @param {number} targetBytes - The wanted listed definition size in bytes.
 * @returns {object} The schema: string properties whose descriptions carry the padding.
 */
export function paddedSchema(targetBytes) {
   /** @type {{ type: string, properties: Record<string, object> }} The schema under construction. */
   const schema = {
      type: 'object',
      properties: {},
   };
   /**
    * Measure a schema as listed.
    * @param {object} candidate - The schema.
    * @returns {number} The listed definition bytes.
    */
   const measure = (candidate) => definitionBytes('padded_script', 'd'.repeat(20), compileSchema(candidate).listed);
   for (let index = 0; index < 64; index += 1) {
      /** @type {number} The longest description of the next property that keeps the listed size within the target. */
      let fit = 0;
      for (let length = 1; length <= 240; length += 1) {
         const trial = structuredClone(schema);
         trial.properties[`p${index}`] = {
            type: 'string',
            description: 'd'.repeat(length),
         };
         if (measure(trial) <= targetBytes) {
            fit = length;
         }
      }
      if (fit === 0) {
         break;
      }
      schema.properties[`p${index}`] = {
         type: 'string',
         description: 'd'.repeat(fit),
      };
   }
   return schema;
}

/** @type {string} The base64 of a PNG signature and the start of a header chunk. */
export const PNG_BASE64 = btoa(
   String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52),
);
