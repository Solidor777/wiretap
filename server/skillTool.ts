import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { SKILL_FILE_NAME, SKILL_NAME_MAX_CHARS, SKILL_PATH_MAX_CHARS, type SkillFile } from '../shared/skills.js';
import type { EndpointKind, InvokeOptions } from './endpoints.ts';
import { cleanForLog } from './logText.ts';
import type { ToolRegistration } from './mcp.ts';
import type { RegistrySkill } from './skillRegistry.ts';

/** The slice of the Foundry bridge `read_skill` reads. */
export interface SkillBridge {
   // The skills of the endpoint a call with the same `endpoint` option would reach, the gated and held ones left out.
   skills: (options?: InvokeOptions) => RegistrySkill[];
}

/** The arguments of a `read_skill` call, as the zod shape has validated them. */
interface ReadSkillArgs {
   // The skill to read; absent lists the skills.
   name?: string;
   // A path from the skill's SKILL.md; absent reads SKILL.md itself.
   file?: string;
}

// The MCP name of the guide reader.
export const SKILL_TOOL_NAME: string = 'read_skill';

// The one-line description the client lists; at most the 160-character description target.
export const SKILL_TOOL_DESCRIPTION: string =
   'List the guides (agent skills) that Wiretap and its add-on modules provide; ' +
   "pass name to read one's SKILL.md, and file for one of its other files.";

// The line a dispatcher session's `read_skill` puts before every file it returns: the guides name tools as
// `mcp__wiretap__<tool>`, which a dispatcher session lists only for the tools it does not dispatch.
export const DISPATCH_GUIDE_LINE: string =
   'Wiretap dispatcher session: a tool named mcp__wiretap__<tool> here is run with run_script or run_change_script ' +
   'and name: "<tool>", or called directly when it is listed.';

// The most UTF-8 bytes of a caller's name or path an error text echoes.
const ECHO_MAX_BYTES: number = 64;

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
 * @param {string} text - The error text, `<CODE>: <message>`.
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
 * Order two listing rows by name in code-unit order (the default string comparison, not a locale collation).
 * @param {[string, string]} a - One row.
 * @param {[string, string]} b - The other row.
 * @returns {number} Negative, zero or positive as `a` sorts before, with or after `b`.
 */
function byName(a: [string, string], b: [string, string]): number {
   if (a[0] < b[0]) {
      return -1;
   }
   return a[0] > b[0] ? 1 : 0;
}

/**
 * Create the `read_skill` tool. It reads the skills from the bridge at call time and changes nothing: no arguments
 * list `[name, description]` rows sorted by name in code-unit order, `name` reads that skill's SKILL.md, and `name`
 * with `file` reads that file. A long result goes through the session's result enforcer like any other. In a
 * dispatcher session every file it returns starts with `DISPATCH_GUIDE_LINE` and an empty line; the listing and the
 * errors are the same in every session.
 * @param {SkillBridge} bridge - The Foundry bridge whose skill listing the tool reads.
 * @returns {(endpoint?: EndpointKind, dispatcher?: boolean) => ToolRegistration} Builds the registration for a
 *          session that routes to `endpoint` (undefined for the router's default order) and is a dispatcher session
 *          when `dispatcher` is true.
 */
export function createSkillTool(
   bridge: SkillBridge,
): (endpoint?: EndpointKind, dispatcher?: boolean) => ToolRegistration {
   return (endpoint?: EndpointKind, dispatcher?: boolean): ToolRegistration => {
      // The routing options of the session's other tools, so the tool reads the skills of the endpoint they reach.
      const routing: InvokeOptions = endpoint === undefined ? {} : { endpoint };

      /**
       * Answer one `read_skill` call.
       * @param {ReadSkillArgs} args - The validated arguments.
       * @returns {Promise<CallToolResult>} The listing, the file text, or an error result.
       */
      async function handler(args: ReadSkillArgs): Promise<CallToolResult> {
         // The skills the session's endpoint lists now.
         const skills: RegistrySkill[] = bridge.skills(routing);
         if (args.name === undefined) {
            if (args.file !== undefined) {
               return errorResult('ARGS_INVALID: file needs a skill name');
            }
            // The rows, sorted by name in code-unit order.
            const rows: [string, string][] = skills
               .map((skill): [string, string] => [
                  skill.name,
                  skill.description,
               ])
               .sort(byName);
            return textResult(JSON.stringify({ skills: rows }));
         }
         // The named skill, if the endpoint lists it.
         const skill: RegistrySkill | undefined = skills.find((candidate) => candidate.name === args.name);
         // The name as an error text may echo it.
         const shownName: string = cleanForLog(args.name, ECHO_MAX_BYTES);
         if (skill === undefined) {
            return errorResult(`SKILL_NOT_FOUND: no skill named "${shownName}" is available; call read_skill with no `
               + 'arguments to list the skills');
         }
         // The path to read; SKILL.md when none is given.
         const path: string = args.file ?? SKILL_FILE_NAME;
         // The file at that path, if the skill has one.
         const found: SkillFile | undefined = skill.files.find((entry) => entry.path === path);
         if (found === undefined) {
            // The paths the skill does have, for the error text.
            const paths: string = skill.files.map((entry) => entry.path).join(', ');
            return errorResult(`SKILL_FILE_NOT_FOUND: skill "${shownName}" has no file `
               + `"${cleanForLog(path, ECHO_MAX_BYTES)}"; its files are ${paths}`);
         }
         return textResult(dispatcher === true ? `${DISPATCH_GUIDE_LINE}\n\n${found.text}` : found.text);
      }

      return {
         name: SKILL_TOOL_NAME,
         description: SKILL_TOOL_DESCRIPTION,
         inputSchema: {
            name: z.string().min(1).max(SKILL_NAME_MAX_CHARS).optional().describe('Skill name from the list.'),
            file: z.string().min(1).max(SKILL_PATH_MAX_CHARS).optional().describe("A path from the skill's SKILL.md."),
         },
         mutates: false,
         handler,
      };
   };
}
