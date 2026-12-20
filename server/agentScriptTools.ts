/**
 * The agent script tools: `save_script` and `disable_script`, which run in the sidecar like the backup tools, and the
 * call route of each saved tool `agent__<name>`. `save_script` is judged on the `allowAgentScripts` gate of the GM
 * endpoint the session routes to; `disable_script` works with every gate closed. A call of a saved tool reads the
 * store once, before the send, and sends the enabled version's code, hash and definition to the routed GM client,
 * which judges the gate again and runs it; a disable or a new save never stops a call already sent. No result, error
 * or log line holds the saved code, and an ack holds no hash.
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { gateDenial } from '../shared/gates.js';
import { AGENT_SCRIPT_HASH_MISMATCH, GATE_DENIED, OP_RUN_AGENT_SCRIPT, TOOL_GONE } from '../shared/protocol.js';
import { AGENT_PREFIX } from '../shared/scripts.js';
import { sha256Hex } from '../shared/skills.js';
import type { ApprovalAsk, AskFor } from './approvalElicit.ts';
import type { AgentScriptListing, AgentScriptStore, DisableOutcome, SaveOutcome } from './agentScripts.ts';
import {
   BridgeError,
   noEndpoint,
   toolReplyWaitMs,
   type EndpointKind,
   type EndpointSnapshot,
   type InvokeOptions,
} from './endpoints.ts';
import { cleanForLog } from './logText.ts';
import type { ToolRegistration } from './mcp.ts';
import { toolContent, type AckImage } from './resultContent.ts';
import { failureResult, type ToolExtra, type ToolHandler } from './resultBudget.ts';
import type { RegistryTool } from './toolRegistry.ts';
import { truncateUtf8 } from './utf8.ts';

/** The name of the tool that saves a script. */
export const SAVE_SCRIPT_TOOL: string = 'save_script';

/** The name of the tool that disables a saved script. */
export const DISABLE_SCRIPT_TOOL: string = 'disable_script';

/** The description `save_script` is listed with. */
export const SAVE_SCRIPT_DESCRIPTION: string = 'Save client code (an async function body of ctx, args) as the tool '
   + 'agent__<name>; saving again adds a version. The human sees it. Needs allowAgentScripts.';

/** The description `disable_script` is listed with. */
export const DISABLE_SCRIPT_DESCRIPTION: string = 'Turn off the saved tool agent__<name>; it disappears. Works with '
   + 'every gate closed; saving its code again makes a new version.';

/** The bound of every error text of `save_script` and `disable_script`, `<code>: <message>` whole, in UTF-8 bytes. */
const TOOL_ERROR_MAX_BYTES: number = 256;

/** The bound of a saved tool name in a log line, in UTF-8 bytes. */
const NAME_LOG_BYTES: number = 64;

/** The slice of the Foundry bridge the agent script tools use. */
export interface AgentScriptBridge {
   /**
    * Send one op to the GM endpoint the options route to and answer what its client acked, images included, and the
    * kind of that endpoint.
    */
   invokeWithImages(
      op: string,
      params: object,
      options?: InvokeOptions,
   ): Promise<{ result: unknown; images: AckImage[]; kind: EndpointKind }>;
   /** The snapshot of the GM endpoint the options route to, or undefined when none can be reached. */
   snapshot(options?: InvokeOptions): EndpointSnapshot | undefined;
}

/** The agent script tools of one MCP server, built once and shared by every session. */
export interface AgentScriptTools {
   /** The `save_script` and `disable_script` registrations of a session that routes to `endpoint`. */
   fixed(endpoint?: EndpointKind): ToolRegistration[];
   /** The saved tools a session that routes to `endpoint` lists now. */
   listed(endpoint?: EndpointKind): RegistryTool[];
   /**
    * The call handler of a listed saved tool in a session that routes to `endpoint`, holds `connection` and builds
    * each call's approval ask with `askFor`; `ran`, when given, is told the kind of the endpoint that answered a call
    * with a result, and is not called for a call that ended in an error. The handler throws a failed call's error.
    */
   handler(
      tool: RegistryTool,
      endpoint: EndpointKind | undefined,
      connection: string,
      askFor: AskFor,
      ran?: (kind: EndpointKind) => void,
   ): ToolHandler<Record<string, unknown>>;
}

/** The dependencies of the agent script tools. */
export interface AgentScriptToolsDeps {
   /** The Foundry bridge. */
   bridge: AgentScriptBridge;
   /** The agent script store. */
   store: AgentScriptStore;
   /** Receives one sidecar log line (default: `console.log`). */
   log?: (line: string) => void;
}

/** The arguments of `save_script`. */
interface SaveArgs {
   name: string;
   description: string;
   inputSchema: Record<string, unknown>;
   code: string;
   requires: 'api' | 'dom';
   mutates: boolean;
   gate?: string;
   budgetBytes?: number;
}

/** The arguments of `disable_script`. */
interface DisableArgs {
   name: string;
}

/**
 * Wrap text as a tool result of one text item.
 * @param {string} text - The text.
 * @returns {CallToolResult} The tool result.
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
 * Build an error of `save_script` or `disable_script` whose `<code>: <message>` text fits `TOOL_ERROR_MAX_BYTES`.
 * @param {string} code - The error code.
 * @param {string} message - The message, cut to fit.
 * @returns {BridgeError} The error.
 */
function fittedError(code: string, message: string): BridgeError {
   return new BridgeError(code, truncateUtf8(message, TOOL_ERROR_MAX_BYTES - Buffer.byteLength(`${code}: `, 'utf8')));
}

/**
 * Answer a failure of `save_script` or `disable_script`, a bridge error cut to `TOOL_ERROR_MAX_BYTES` in all.
 * @param {unknown} cause - The thrown value.
 * @returns {CallToolResult} The error result.
 */
function toolFailure(cause: unknown): CallToolResult {
   return failureResult(cause instanceof BridgeError ? fittedError(cause.code, cause.message) : cause);
}

/**
 * Build the agent script tools over one bridge and one store.
 * @param {AgentScriptToolsDeps} deps - The bridge, the store and the optional log sink.
 * @returns {AgentScriptTools} The fixed registrations, the saved-tool listing and the saved-tool call handlers.
 */
export function createAgentScriptTools(deps: AgentScriptToolsDeps): AgentScriptTools {
   // The Foundry bridge and the agent script store.
   const { bridge, store }: AgentScriptToolsDeps = deps;
   // The sidecar log.
   const log: (line: string) => void = deps.log ?? ((line: string): void => console.log(line));

   /**
    * The routing options of a session's endpoint kind.
    * @param {EndpointKind} [endpoint] - The kind the session routes to; undefined for no restriction.
    * @returns {InvokeOptions} `{ endpoint }`, or no option.
    */
   function routeOf(endpoint?: EndpointKind): InvokeOptions {
      return endpoint === undefined ? {} : { endpoint };
   }

   /**
    * Save a new version of a script while the routed endpoint reports `allowAgentScripts` open.
    * @param {SaveArgs} args - The validated arguments.
    * @param {EndpointKind} [endpoint] - The kind the session routes to.
    * @returns {Promise<CallToolResult>} The ack `{ ok, name, version }`, with `warnings` when the save passed a
    * guideline, or the error.
    */
   async function saveScript(args: SaveArgs, endpoint?: EndpointKind): Promise<CallToolResult> {
      try {
         // The routed endpoint's snapshot, read for its gate.
         const snapshot: EndpointSnapshot | undefined = bridge.snapshot(routeOf(endpoint));
         if (snapshot === undefined) {
            throw noEndpoint(endpoint);
         }
         // The gate's denial on that snapshot, or null when it is open.
         const denial: ReturnType<typeof gateDenial> = gateDenial(snapshot.gateState, 'allowAgentScripts');
         if (denial !== null) {
            throw new BridgeError(GATE_DENIED, denial.message);
         }
         // The store's outcome.
         const saved: SaveOutcome = store.save({
            name: AGENT_PREFIX + args.name,
            description: args.description,
            inputSchema: args.inputSchema,
            code: args.code,
            requires: args.requires,
            mutates: args.mutates,
            ...(args.gate === undefined ? {} : { gate: args.gate }),
            ...(args.budgetBytes === undefined ? {} : { budgetBytes: args.budgetBytes }),
         });
         if (!saved.ok) {
            throw new BridgeError(saved.code, saved.message);
         }
         // The ack fields are bounded to 256 bytes; the warnings are added beyond that bound.
         return textResult(JSON.stringify({
            ok: true,
            name: saved.name,
            version: saved.version,
            ...(saved.warnings === undefined ? {} : { warnings: saved.warnings }),
         }));
      } catch (cause) {
         return toolFailure(cause);
      }
   }

   /**
    * Disable the enabled version of a saved script; no gate is judged.
    * @param {DisableArgs} args - The validated arguments.
    * @param {EndpointKind} [endpoint] - The kind the session routes to.
    * @returns {Promise<CallToolResult>} The ack `{ ok, name, disabled }`, or the error.
    */
   async function disableScript(args: DisableArgs, endpoint?: EndpointKind): Promise<CallToolResult> {
      try {
         if (bridge.snapshot(routeOf(endpoint)) === undefined) {
            throw noEndpoint(endpoint);
         }
         // The store's outcome.
         const disabled: DisableOutcome = store.disable(AGENT_PREFIX + args.name);
         if (!disabled.ok) {
            throw new BridgeError(disabled.code, disabled.message);
         }
         return textResult(JSON.stringify({
            ok: true,
            name: disabled.name,
            disabled: disabled.disabled,
         }));
      } catch (cause) {
         return toolFailure(cause);
      }
   }

   /**
    * Run one call of a saved tool: the enabled version is read once, checked against the listed signature and its own
    * hash, and sent with its code to the routed endpoint. An error is thrown, not answered, so the write log wrapper
    * around this handler reads the documents it says were already written; the result enforcer around both words it.
    * @param {RegistryTool} tool - The listed tool the arguments were validated against.
    * @param {Record<string, unknown>} args - The validated arguments.
    * @param {EndpointKind | undefined} endpoint - The kind the session routes to.
    * @param {string} connection - The session's connection key, sent with the call.
    * @param {AbortSignal | undefined} signal - The MCP request's abort signal, which cancels the call at the client.
    * @param {ApprovalAsk} ask - Puts an approval question of the call to the person behind its MCP request.
    * @param {(kind: EndpointKind) => void} [ran] - Told the kind of the endpoint that answered with a result.
    * @returns {Promise<CallToolResult>} The script's result as a text item followed by its image items.
    * @throws {BridgeError} `TOOL_GONE`, `AGENT_SCRIPT_HASH_MISMATCH`, or the error the call ended with.
    */
   async function callSaved(
      tool: RegistryTool,
      args: Record<string, unknown>,
      endpoint: EndpointKind | undefined,
      connection: string,
      signal: AbortSignal | undefined,
      ask: ApprovalAsk,
      ran?: (kind: EndpointKind) => void,
   ): Promise<CallToolResult> {
      // The enabled version of the name, read once before the send.
      const found: AgentScriptListing | undefined = store.find(tool.name);
      if (found === undefined || found.tool.signature !== tool.signature) {
         throw new BridgeError(TOOL_GONE, 'The saved script was disabled or replaced; list the tools again.');
      }
      if (sha256Hex(found.entry.code) !== found.entry.sha256) {
         log(`Wiretap sidecar | agent script ${cleanForLog(found.entry.name, NAME_LOG_BYTES)} version `
            + `${found.entry.version} does not match its sha256; the call was refused`);
         throw new BridgeError(
            AGENT_SCRIPT_HASH_MISMATCH,
            'The saved code does not match its sha256; it is not run.',
         );
      }
      // What the client answered: the result, the images acked beside it and the kind of the endpoint that ran it.
      const { result, images, kind } = await bridge.invokeWithImages(OP_RUN_AGENT_SCRIPT, {
         name: found.entry.name,
         version: found.entry.version,
         sha256: found.entry.sha256,
         code: found.entry.code,
         definition: found.definition,
         args,
      }, {
         ...routeOf(endpoint),
         dom: found.entry.requires === 'dom',
         replyWaitMs: toolReplyWaitMs(found.tool, args),
         connection,
         signal,
         ask,
      });
      ran?.(kind);
      return { content: toolContent(result, images) };
   }

   return {
      fixed: (endpoint?: EndpointKind): ToolRegistration[] => [
         {
            name: SAVE_SCRIPT_TOOL,
            description: SAVE_SCRIPT_DESCRIPTION,
            inputSchema: {
               name: z.string().min(1).max(43),
               description: z.string().min(1),
               inputSchema: z.record(z.string(), z.unknown()),
               code: z.string().min(1),
               requires: z.enum([
                  'api',
                  'dom',
               ]),
               mutates: z.boolean(),
               gate: z.string().max(64).optional(),
               budgetBytes: z.number().int().min(1).optional(),
            },
            mutates: true,
            handler: (args: SaveArgs): Promise<CallToolResult> => saveScript(args, endpoint),
            requiresUserInteraction: true,
         },
         {
            name: DISABLE_SCRIPT_TOOL,
            description: DISABLE_SCRIPT_DESCRIPTION,
            inputSchema: {
               name: z.string().min(1).max(43).describe('Short name; the tool is agent__<name>.'),
            },
            mutates: true,
            handler: (args: DisableArgs): Promise<CallToolResult> => disableScript(args, endpoint),
         },
      ],
      listed: (endpoint?: EndpointKind): RegistryTool[] => store.listed()
         .filter((listing: AgentScriptListing): boolean => bridge.snapshot({
            ...routeOf(endpoint),
            dom: listing.entry.requires === 'dom',
         }) !== undefined)
         .map((listing: AgentScriptListing): RegistryTool => listing.tool),
      handler: (
         tool: RegistryTool,
         endpoint: EndpointKind | undefined,
         connection: string,
         askFor: AskFor,
         ran?: (kind: EndpointKind) => void,
      ): ToolHandler<Record<string, unknown>> => (
         args: Record<string, unknown>,
         extra: ToolExtra,
      ): Promise<CallToolResult> => callSaved(
         tool,
         args,
         endpoint,
         connection,
         extra.signal,
         askFor(extra),
         ran,
      ),
   };
}
