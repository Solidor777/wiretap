/*
 * Dispatcher mode. A session opened with `?tools=dispatcher` lists a small fixed set of tools instead of every tool:
 * `read_handle`, `read_skill`, the four dispatcher tools of this file, and every tool that sets
 * `requiresUserInteraction`. Every other tool of the normal list sits in the session's dispatch table and is reached
 * through `list_scripts`, `describe_script`, `run_script` and `run_change_script`, which call the very handler a
 * normal session registers, after the same zod check, so a dispatched call behaves exactly like the direct call
 * (routing, gates, write permissions, approval, write log, result budget, handles, cancel and reply wait). The
 * `requiresUserInteraction` tools stay listed because a client prompts the human before each call of a listed tool
 * that carries the user-interaction meta entry; behind `run_change_script` that per-call prompt would be lost.
 */
import { McpError, ErrorCode, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
   getParseErrorMessage,
   normalizeObjectSchema,
   objectFromShape,
   safeParseAsync,
   type AnyObjectSchema,
} from '@modelcontextprotocol/sdk/server/zod-compat.js';
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js';
import { z } from 'zod';
import { DISPATCHER_TOOL_NAMES } from '../shared/scripts.js';
import { cleanForLog } from './logText.ts';
import type { ToolRegistration } from './mcp.ts';
import type { ToolExtra, ToolHandler } from './resultBudget.ts';
import { argumentSchema, type RegistryTool } from './toolRegistry.ts';

export { DISPATCHER_TOOL_NAMES };

// The initialize URL query parameter that chooses the session's tool list.
export const DISPATCHER_QUERY_PARAM: string = 'tools';

// The one accepted value of `DISPATCHER_QUERY_PARAM`; it opens a dispatcher session.
export const DISPATCHER_MODE: string = 'dispatcher';

// The dispatcher tool that lists the tools behind the dispatcher.
export const LIST_SCRIPTS_TOOL: string = 'list_scripts';

// The dispatcher tool that shows one dispatched tool's arguments and flags.
export const DESCRIBE_SCRIPT_TOOL: string = 'describe_script';

// The dispatcher tool that runs a dispatched tool that changes nothing.
export const RUN_SCRIPT_TOOL: string = 'run_script';

// The dispatcher tool that runs a dispatched tool that changes the world or a Wiretap file.
export const RUN_CHANGE_SCRIPT_TOOL: string = 'run_change_script';

// The prefix Claude Code and the guides put before a Wiretap tool name; the run tools and `describe_script` accept a
// name with it, so a name copied from a guide works.
export const TOOL_NAME_PREFIX: string = 'mcp__wiretap__';

// The error code of a name that no tool behind the dispatcher has.
export const SCRIPT_NOT_FOUND: string = 'SCRIPT_NOT_FOUND';

// The error code of a dispatched tool run with the run tool of the other family.
export const WRONG_RUN_TOOL: string = 'WRONG_RUN_TOOL';

// The server instructions a dispatcher session receives at initialize. Constraint: at most `INSTRUCTIONS_MAX_CHARS`
// characters, no word "skill", and every `mcp__wiretap__<tool>` it names is a tool a dispatcher session lists.
export const DISPATCHER_INSTRUCTIONS: string =
   'Wiretap connects this session to the live Foundry VTT world through a GM browser. Most tools sit behind a ' +
   'dispatcher: list them with mcp__wiretap__list_scripts, read the arguments of one with ' +
   'mcp__wiretap__describe_script, then run it with mcp__wiretap__run_script (reads) or ' +
   'mcp__wiretap__run_change_script (changes). A result over the size cap comes back as a handle: page it with ' +
   'mcp__wiretap__read_handle (offset and length, or paths into the stored JSON). Tools can appear or vanish while ' +
   'the session runs; list them again.';

// The most UTF-8 bytes of a caller's name an error text echoes.
const ECHO_MAX_BYTES: number = 64;

// The longest name a dispatcher tool accepts: a 50-character tool name with `TOOL_NAME_PREFIX` fits.
const NAME_MAX_CHARS: number = 64;

/** A tool behind the dispatcher: what the run tools need to check and call it, and what `describe_script` shows. */
export interface DispatchedTool {
   /** The tool name. */
   name: string;
   /** The one-line description a normal session lists. */
   description: string;
   /** Whether a call changes the world or a file Wiretap keeps for the GM. */
   mutates: boolean;
   /** Whether a changing call may delete or overwrite existing content; false for every read-only tool. */
   destructive: boolean;
   /** The tool's version, when it has one (registry and saved tools). */
   version?: string;
   /** The object schema the SDK would parse the arguments of a direct call with. */
   schema: AnyObjectSchema;
   /** The handler a direct registration gets, with its result enforcer and write log already applied. */
   handler: ToolHandler<Record<string, unknown>>;
   /** The change signature of a registry or saved tool; absent for a fixed tool, which never changes. */
   signature?: string;
}

/** The tools a dispatcher session runs through the dispatcher, keyed by name. */
export type DispatchTable = Map<string, DispatchedTool>;

/** The arguments of `describe_script`. */
interface DescribeArgs {
   // The tool name, with or without `TOOL_NAME_PREFIX`.
   name: string;
}

/** The arguments of `run_script` and `run_change_script`. */
interface RunArgs {
   // The tool name, with or without `TOOL_NAME_PREFIX`.
   name: string;
   // The tool's arguments; absent means none.
   args?: Record<string, unknown>;
}

/**
 * Build a one-item text result.
 * @param {string} text - The text.
 * @returns {CallToolResult} The result.
 */
function textResult(text: string): CallToolResult {
   return {
      content: [
         {
            type: 'text',
            text,
         },
      ],
   };
}

/**
 * Build a one-item error result.
 * @param {string} text - The error text, `<CODE>: <message>` or the SDK's validation text.
 * @returns {CallToolResult} The result, marked as an error.
 */
function errorResult(text: string): CallToolResult {
   return {
      isError: true,
      content: [
         {
            type: 'text',
            text,
         },
      ],
   };
}

/**
 * Tell whether a dispatcher session lists a tool directly instead of putting it behind the dispatcher: `read_handle`
 * and `read_skill` (a client needs the first to read any large result and the second to find the guide), and every
 * tool that asks for a user prompt before each call. The rule is by property apart from those two names, so a new
 * tool falls on the right side without a change here.
 * @param {{ name: string, requiresUserInteraction?: boolean }} tool - The tool.
 * @returns {boolean} Whether the session lists it directly.
 */
export function isListedInDispatcher(tool: { name: string; requiresUserInteraction?: boolean }): boolean {
   return tool.name === 'read_handle' || tool.name === 'read_skill' || tool.requiresUserInteraction === true;
}

/**
 * Build the dispatch entry of a sidecar built-in or extra tool. The schema is the SDK's own wrapping of the raw shape
 * (an empty shape, which `normalizeObjectSchema` does not wrap, becomes the empty object the SDK parses a direct call
 * with).
 * @param {ToolRegistration} registration - The tool.
 * @param {ToolHandler<Record<string, unknown>>} handler - The handler a direct registration of it gets.
 * @returns {DispatchedTool} The entry, with no version and no signature.
 */
export function dispatchedFromRegistration(
   registration: ToolRegistration,
   handler: ToolHandler<Record<string, unknown>>,
): DispatchedTool {
   return {
      name: registration.name,
      description: registration.description,
      mutates: registration.mutates,
      destructive: registration.mutates && registration.destructive !== false,
      schema: normalizeObjectSchema(registration.inputSchema) ?? objectFromShape(registration.inputSchema),
      handler,
   };
}

/**
 * Build the dispatch entry of a registry or saved tool.
 * @param {RegistryTool} tool - The tool as the registry or the agent script store lists it.
 * @param {ToolHandler<Record<string, unknown>>} handler - The handler a direct registration of it gets.
 * @returns {DispatchedTool} The entry; its schema is strict when the tool is strict.
 */
export function dispatchedFromRegistry(
   tool: RegistryTool,
   handler: ToolHandler<Record<string, unknown>>,
): DispatchedTool {
   return {
      name: tool.name,
      description: tool.description,
      mutates: tool.mutates,
      destructive: tool.mutates && tool.destructive,
      version: tool.version,
      schema: argumentSchema(tool),
      handler,
      signature: tool.signature,
   };
}

/**
 * Read the table name out of a name a caller gave: `TOOL_NAME_PREFIX` is removed from its start.
 * @param {string} name - The name as given.
 * @returns {string} The name without the prefix; any other name as it is.
 */
export function resolveDispatchName(name: string): string {
   return name.startsWith(TOOL_NAME_PREFIX) ? name.slice(TOOL_NAME_PREFIX.length) : name;
}

/**
 * Order two `list_scripts` rows by name in code-unit order (the default string comparison, not a locale collation).
 * @param {[string, string, boolean]} a - One row.
 * @param {[string, string, boolean]} b - The other row.
 * @returns {number} Negative, zero or positive as `a` sorts before, with or after `b`.
 */
function byName(a: [string, string, boolean], b: [string, string, boolean]): number {
   if (a[0] < b[0]) {
      return -1;
   }
   return a[0] > b[0] ? 1 : 0;
}

/**
 * Build the error of a name the table does not hold.
 * @param {string} name - The name as the caller gave it.
 * @returns {CallToolResult} The `SCRIPT_NOT_FOUND` error result.
 */
function notFound(name: string): CallToolResult {
   return errorResult(`${SCRIPT_NOT_FOUND}: no tool named "${cleanForLog(name, ECHO_MAX_BYTES)}" runs through the `
      + 'dispatcher; call list_scripts to list them.');
}

/**
 * Build the handler of a run tool: look the tool up at call time, refuse the other family, check the arguments with
 * the tool's own schema exactly as the SDK checks a direct call, then call the tool's handler with this call's own
 * `extra`, so the abort signal and the request of the approval ask are this call's.
 * @param {DispatchTable} table - The session's dispatch table.
 * @param {boolean} changes - Whether this run tool runs the changing tools.
 * @returns {ToolHandler<RunArgs>} The handler; the target's result is returned unchanged.
 */
function makeRunHandler(table: DispatchTable, changes: boolean): ToolHandler<RunArgs> {
   return async (args: RunArgs, extra: ToolExtra): Promise<CallToolResult> => {
      // The tool the name resolves to, if the table holds it now.
      const entry: DispatchedTool | undefined = table.get(resolveDispatchName(args.name));
      if (entry === undefined) {
         return notFound(args.name);
      }
      if (entry.mutates && !changes) {
         return errorResult(`${WRONG_RUN_TOOL}: ${entry.name} changes the world; run it with `
            + `${RUN_CHANGE_SCRIPT_TOOL}.`);
      }
      if (!entry.mutates && changes) {
         return errorResult(`${WRONG_RUN_TOOL}: ${entry.name} does not change the world; run it with `
            + `${RUN_SCRIPT_TOOL}.`);
      }
      // The arguments as the tool's own schema judges them.
      const parsed: { success: true; data: unknown } | { success: false; error: unknown } = await safeParseAsync(
         entry.schema,
         args.args ?? {},
      );
      if (!parsed.success) {
         // The text the SDK answers the same direct call with.
         const message: string = new McpError(
            ErrorCode.InvalidParams,
            `Input validation error: Invalid arguments for tool ${entry.name}: ${getParseErrorMessage(parsed.error)}`,
         ).message;
         return errorResult(message);
      }
      return entry.handler(parsed.data as Record<string, unknown>, extra);
   };
}

/**
 * Create the four dispatcher tools over a session's dispatch table, in the order `list_scripts`, `describe_script`,
 * `run_script`, `run_change_script`. Each reads the table at call time, so a sync that changes it needs no new
 * registration. The run tools are self-enforced: the handler they call already passed its own result enforcer.
 * @param {DispatchTable} table - The session's dispatch table.
 * @returns {ToolRegistration[]} The four registrations.
 */
export function createDispatcherTools(table: DispatchTable): ToolRegistration[] {
   // The `name` argument of the three tools that take one.
   const nameArg: z.ZodString = z.string().min(1).max(NAME_MAX_CHARS).describe('Tool name from list_scripts.');
   // The arguments of both run tools.
   const runShape: { name: z.ZodString; args: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>> } = {
      name: nameArg,
      args: z.record(z.string(), z.unknown()).optional().describe("The tool's arguments; see describe_script."),
   };

   /**
    * Answer one `list_scripts` call.
    * @returns {Promise<CallToolResult>} The `[name, description, mutates]` rows, sorted by name.
    */
   async function listScripts(): Promise<CallToolResult> {
      // The rows, sorted by name in code-unit order.
      const rows: [string, string, boolean][] = [...table.values()]
         .map((entry): [string, string, boolean] => [
            entry.name,
            entry.description,
            entry.mutates,
         ])
         .sort(byName);
      return textResult(JSON.stringify({ scripts: rows }));
   }

   /**
    * Answer one `describe_script` call.
    * @param {DescribeArgs} args - The validated arguments.
    * @returns {Promise<CallToolResult>} The tool's description, argument JSON Schema and flags, or an error result.
    */
   async function describeScript(args: DescribeArgs): Promise<CallToolResult> {
      // The tool the name resolves to, if the table holds it now.
      const entry: DispatchedTool | undefined = table.get(resolveDispatchName(args.name));
      if (entry === undefined) {
         return notFound(args.name);
      }
      return textResult(JSON.stringify({
         name: entry.name,
         description: entry.description,
         // The SDK's own listing conversion, so the schema equals the one a normal session lists.
         inputSchema: toJsonSchemaCompat(entry.schema, {
            strictUnions: true,
            pipeStrategy: 'input',
         }),
         mutates: entry.mutates,
         destructive: entry.destructive,
         ...(entry.version === undefined ? {} : { version: entry.version }),
      }));
   }

   return [
      {
         name: LIST_SCRIPTS_TOOL,
         description: 'List the tools behind the dispatcher as [name, description, mutates] rows, sorted by name.',
         inputSchema: {},
         mutates: false,
         handler: listScripts,
      },
      {
         name: DESCRIBE_SCRIPT_TOOL,
         description: "Show a dispatched tool's description, argument JSON Schema, mutates, destructive and version.",
         inputSchema: { name: nameArg },
         mutates: false,
         handler: describeScript,
      },
      {
         name: RUN_SCRIPT_TOOL,
         description: 'Run a dispatched tool that does not change the world, with its args. A tool that changes it '
            + 'needs run_change_script.',
         inputSchema: runShape,
         mutates: false,
         selfEnforced: true,
         handler: makeRunHandler(table, false),
      },
      {
         name: RUN_CHANGE_SCRIPT_TOOL,
         description: 'Run a dispatched tool that changes the world or a Wiretap file, with its args. A read-only '
            + 'tool needs run_script.',
         inputSchema: runShape,
         mutates: true,
         selfEnforced: true,
         handler: makeRunHandler(table, true),
      },
   ];
}
