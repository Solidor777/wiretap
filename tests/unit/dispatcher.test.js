// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { normalizeObjectSchema } from '@modelcontextprotocol/sdk/server/zod-compat.js';
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js';
import { z } from 'zod';
import {
   SCRIPT_NOT_FOUND,
   WRONG_RUN_TOOL,
   createDispatcherTools,
   dispatchedFromRegistration,
   dispatchedFromRegistry,
   isListedInDispatcher,
   resolveDispatchName,
} from '../../server/dispatcher.ts';
import { argumentSchema, sanitizeRegistry } from '../../server/toolRegistry.ts';
import { registryPayload, script } from './scriptFixtures.js';

/** @typedef {import('../../server/dispatcher.ts').DispatchTable} DispatchTable */
/** @typedef {import('../../server/mcp.ts').ToolRegistration} ToolRegistration */
/** @typedef {import('@modelcontextprotocol/sdk/types.js').CallToolResult} CallToolResult */

/**
 * @typedef {object} Setup
 * @property {Record<string, ToolRegistration>} tools - The four dispatcher tools, by name.
 * @property {Record<string, import('vitest').Mock>} handlers - The handler of each table entry, by name.
 * @property {import('../../server/toolRegistry.ts').RegistryTool} strict - The registry tool behind `mock_strict`.
 */

/** @type {{ signal: AbortSignal, requestId: number }} The SDK call context every dispatcher call under test passes. */
const EXTRA = {
   signal: new AbortController().signal,
   requestId: 1,
};

/**
 * The table entries of `setup` that take no arguments, as `[name, description, mutates]` rows.
 * @type {[string, string, boolean][]}
 */
const PLAIN_ROWS = [
   [
      'mock_b',
      'MOCK_B',
      true,
   ],
   [
      'Mod__a',
      'MOCK_A',
      false,
   ],
   [
      'mock_a',
      'MOCK_A',
      false,
   ],
];

/**
 * Build a tool handler that answers every call with the text `MOCK_RESULT`.
 * @returns {import('vitest').Mock} A spy that resolves each call with that one text item.
 */
function mockHandler() {
   return vi.fn(async () => ({
      content: [
         {
            type: 'text',
            text: 'MOCK_RESULT',
         },
      ],
   }));
}

/**
 * Read the text of a tool result's first item.
 * @param {CallToolResult} result - What a tool handler answered.
 * @returns {string} The first item's text.
 */
function text(result) {
   return result.content[0].text;
}

/**
 * Build the registry tool `mock_strict`: one string argument `text` and `additionalProperties: false`.
 * @returns {import('../../server/toolRegistry.ts').RegistryTool} The tool as the sidecar's sanitizing accepts it.
 */
function strictRegistryTool() {
   return sanitizeRegistry(registryPayload([
      script('mock_strict', {
         inputSchema: {
            type: 'object',
            properties: { text: { type: 'string' } },
            additionalProperties: false,
         },
      }),
   ]), () => undefined).tools[0];
}

/**
 * Build a dispatch table and the four dispatcher tools over it. The table holds `mock_b` (changing), `Mod__a` and
 * `mock_a` (read-only, no arguments), `mock_fixed` (a changing, non-destructive built-in with `text` of at most 8
 * characters) and the strict registry tool `mock_strict` (read-only).
 * @returns {Setup} The four dispatcher tools, the table entries' handlers and the registry tool behind `mock_strict`.
 */
function setup() {
   /** @type {Record<string, import('vitest').Mock>} The handler of each table entry, by name. */
   const handlers = {
      mock_b: mockHandler(),
      Mod__a: mockHandler(),
      mock_a: mockHandler(),
      mock_fixed: mockHandler(),
      mock_strict: mockHandler(),
   };
   /** @type {import('../../server/toolRegistry.ts').RegistryTool} The strict registry tool. */
   const strict = strictRegistryTool();
   /** @type {DispatchTable} The dispatch table under test. */
   const table = new Map();
   for (const [name, description, mutates] of PLAIN_ROWS) {
      table.set(name, dispatchedFromRegistration({
         name,
         description,
         inputSchema: {},
         mutates,
         handler: handlers[name],
      }, handlers[name]));
   }
   table.set('mock_fixed', dispatchedFromRegistration({
      name: 'mock_fixed',
      description: 'MOCK_FIXED',
      inputSchema: { text: z.string().max(8) },
      mutates: true,
      destructive: false,
      handler: handlers.mock_fixed,
   }, handlers.mock_fixed));
   table.set('mock_strict', dispatchedFromRegistry(strict, handlers.mock_strict));
   return {
      tools: Object.fromEntries(createDispatcherTools(table).map((tool) => [
         tool.name,
         tool,
      ])),
      handlers,
      strict,
   };
}

/**
 * Parse the issues out of the SDK's argument validation text.
 * @param {string} message - The validation text: a fixed start naming the tool, then the issues as JSON.
 * @param {string} name - The tool name the text names.
 * @returns {Array<{ code: string, path: Array<string | number> }>} The zod issues the text lists, in order.
 */
function issuesOf(message, name) {
   /** @type {string} The fixed start of the text. */
   const head = `MCP error -32602: Input validation error: Invalid arguments for tool ${name}: `;
   expect(message.startsWith(head)).toBe(true);
   return JSON.parse(message.slice(head.length));
}

describe('isListedInDispatcher', () => {
   it('lists read_handle, read_skill and every tool that prompts the human directly, and nothing else', () => {
      expect(isListedInDispatcher({ name: 'read_handle' })).toBe(true);
      expect(isListedInDispatcher({ name: 'read_skill' })).toBe(true);
      expect(isListedInDispatcher({
         name: 'mock_x',
         requiresUserInteraction: true,
      })).toBe(true);
      expect(isListedInDispatcher({ name: 'list_backups' })).toBe(false);
      expect(isListedInDispatcher({
         name: 'disable_script',
         requiresUserInteraction: false,
      })).toBe(false);
   });
});

describe('resolveDispatchName', () => {
   it('resolves the mcp__wiretap__ form of a name to the tool name', () => {
      expect(resolveDispatchName('mcp__wiretap__get_document')).toBe('get_document');
      expect(resolveDispatchName('get_document')).toBe('get_document');
      expect(resolveDispatchName('mcp__other__get_document')).toBe('mcp__other__get_document');
   });
});

describe('dispatcher tools', () => {
   it('lists the dispatched tools as name, description and mutates rows sorted in code-unit order', async () => {
      const { tools } = setup();
      expect(JSON.parse(text(await tools.list_scripts.handler({}, EXTRA)))).toEqual({
         scripts: [
            [
               'Mod__a',
               'MOCK_A',
               false,
            ],
            [
               'mock_a',
               'MOCK_A',
               false,
            ],
            [
               'mock_b',
               'MOCK_B',
               true,
            ],
            [
               'mock_fixed',
               'MOCK_FIXED',
               true,
            ],
            [
               'mock_strict',
               'The mock_strict script.',
               false,
            ],
         ],
      });
   });

   it('describes a fixed tool and a registry tool with the JSON Schema the SDK lists for them', async () => {
      const { tools, strict } = setup();
      const described = JSON.parse(text(await tools.describe_script.handler({ name: 'mock_fixed' }, EXTRA)));
      expect(described.inputSchema).toEqual(toJsonSchemaCompat(normalizeObjectSchema({ text: z.string().max(8) }), {
         strictUnions: true,
         pipeStrategy: 'input',
      }));
      expect(described).toMatchObject({
         name: 'mock_fixed',
         description: 'MOCK_FIXED',
         mutates: true,
         destructive: false,
      });
      expect(described).not.toHaveProperty('version');
      const describedRegistry = JSON.parse(text(await tools.describe_script.handler({ name: 'mock_strict' }, EXTRA)));
      expect(describedRegistry.inputSchema).toEqual(toJsonSchemaCompat(argumentSchema(strict), {
         strictUnions: true,
         pipeStrategy: 'input',
      }));
      expect(describedRegistry.inputSchema.properties).toEqual({ text: { type: 'string' } });
      expect(describedRegistry.inputSchema.additionalProperties).toBe(false);
      expect(describedRegistry).toMatchObject({
         name: 'mock_strict',
         mutates: false,
         destructive: false,
         version: strict.version,
      });
   });

   it('refuses an unknown name in describe_script, run_script and run_change_script with an error naming list_scripts',
      async () => {
         const { tools } = setup();
         for (const name of [
            'describe_script',
            'run_script',
            'run_change_script',
         ]) {
            expect(await tools[name].handler({ name: 'no_such_tool' }, EXTRA), name).toEqual({
               isError: true,
               content: [
                  {
                     type: 'text',
                     text: `${SCRIPT_NOT_FOUND}: no tool named "no_such_tool" runs through the dispatcher; call `
                        + 'list_scripts to list them.',
                  },
               ],
            });
         }
      });

   it('refuses a changing tool in run_script and a read-only tool in run_change_script without calling it',
      async () => {
         const { tools, handlers } = setup();
         const wrongChange = await tools.run_script.handler({
            name: 'mock_b',
            args: {},
         }, EXTRA);
         expect(wrongChange.isError).toBe(true);
         expect(text(wrongChange)).toBe(`${WRONG_RUN_TOOL}: mock_b changes the world; run it with run_change_script.`);
         const wrongRead = await tools.run_change_script.handler({
            name: 'mock_a',
            args: {},
         }, EXTRA);
         expect(wrongRead.isError).toBe(true);
         expect(text(wrongRead)).toBe(`${WRONG_RUN_TOOL}: mock_a does not change the world; run it with run_script.`);
         expect(handlers.mock_b).not.toHaveBeenCalled();
         expect(handlers.mock_a).not.toHaveBeenCalled();
      });

   it('runs a tool named in the mcp__wiretap__ form', async () => {
      const { tools, handlers } = setup();
      expect(text(await tools.run_script.handler({ name: 'mcp__wiretap__mock_a' }, EXTRA))).toBe('MOCK_RESULT');
      expect(handlers.mock_a).toHaveBeenCalledTimes(1);
      expect(text(await tools.run_change_script.handler({
         name: 'mcp__wiretap__mock_b',
         args: {},
      }, EXTRA))).toBe('MOCK_RESULT');
      expect(handlers.mock_b).toHaveBeenCalledTimes(1);
      const described = JSON.parse(text(await tools.describe_script.handler({ name: 'mcp__wiretap__mock_a' }, EXTRA)));
      expect(described.name).toBe('mock_a');
   });

   it('refuses bad arguments with the SDK validation text before calling the handler', async () => {
      const { tools, handlers } = setup();
      const result = await tools.run_change_script.handler({
         name: 'mock_fixed',
         args: { text: 'x'.repeat(9) },
      }, EXTRA);
      expect(result.isError).toBe(true);
      const issues = issuesOf(text(result), 'mock_fixed');
      expect(issues[0].path).toEqual(['text']);
      expect(handlers.mock_fixed).not.toHaveBeenCalled();
   });

   it('refuses an undeclared argument of a strict tool and drops it for a loose one', async () => {
      const { tools, handlers } = setup();
      const strictResult = await tools.run_script.handler({
         name: 'mock_strict',
         args: {
            text: 'a',
            extra: 1,
         },
      }, EXTRA);
      expect(strictResult.isError).toBe(true);
      expect(issuesOf(text(strictResult), 'mock_strict')[0].code).toBe('unrecognized_keys');
      expect(handlers.mock_strict).not.toHaveBeenCalled();
      await tools.run_change_script.handler({
         name: 'mock_fixed',
         args: {
            text: 'a',
            extra: 1,
         },
      }, EXTRA);
      expect(handlers.mock_fixed).toHaveBeenCalledWith({ text: 'a' }, EXTRA);
   });

   it('passes the parsed arguments and its own call context to the tool handler', async () => {
      const { tools, handlers } = setup();
      await tools.run_script.handler({
         name: 'mock_strict',
         args: { text: 'a' },
      }, EXTRA);
      expect(handlers.mock_strict).toHaveBeenCalledTimes(1);
      expect(handlers.mock_strict.mock.calls[0][0]).toEqual({ text: 'a' });
      expect(handlers.mock_strict.mock.calls[0][1]).toBe(EXTRA);
   });

   it('registers list_scripts and describe_script read-only and enforced, and the run tools self-enforced', () => {
      const { tools } = setup();
      expect(Object.values(tools).map((tool) => [
         tool.name,
         tool.mutates,
         tool.selfEnforced,
      ])).toEqual([
         [
            'list_scripts',
            false,
            undefined,
         ],
         [
            'describe_script',
            false,
            undefined,
         ],
         [
            'run_script',
            false,
            true,
         ],
         [
            'run_change_script',
            true,
            true,
         ],
      ]);
   });
});
