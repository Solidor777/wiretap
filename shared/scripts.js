/**
 * The script definition shared by the Foundry client (which registers scripts) and the sidecar (which validates them
 * and lists each as an MCP tool). Plain JS with no dependencies beyond the other shared modules. One validator judges
 * every definition on both sides, so a client can check what it is about to send with the function the sidecar
 * enforces.
 *
 * A script definition is the wire form of a registered routine; its handler never travels:
 *
 * Fields:
 *
 * `name`: the MCP tool name. Shipped scripts: 1 to 50 characters (`PLUGIN_TOOL_NAME_MAX_CHARS`) of `a-z`, `0-9`,
 * `_` and `-`, starting with a letter, and never holding `__`, which marks plugin and agent names; a shipped name
 * over 32 characters (`CORE_TOOL_NAME_MAX_CHARS`, a guideline) is accepted with a warning. Plugin scripts:
 * `<moduleId>__<tool>`, where `<tool>` uses `A-Z`, `a-z`, `0-9`, `_` and `-` (the alphabet of a module id), at most
 * 50 characters in all (`PLUGIN_TOOL_NAME_MAX_CHARS`), which also bounds the module id: Claude Code lists each tool as
 * `mcp__wiretap__<name>` and the Anthropic API refuses tool names over 64 characters. Agent-saved scripts:
 * `agent__<name>`, at most 50 characters for the same reason, saved through the `save_script` tool. The names in
 * `RESERVED_SCRIPT_NAMES` and `DISPATCHER_TOOL_NAMES` and the names of `Object.prototype` members are refused.
 *
 * `version`: a non-empty string. Semver-like (`MAJOR.MINOR.PATCH`, optional `-prerelease` and `+build`) and at most 32
 * characters (`SCRIPT_VERSION_MAX_CHARS`) are best practices: a script past either is accepted with one warning per
 * best practice it passes.
 *
 * `description`: one non-empty line. Over 160 characters (`DESCRIPTION_TARGET_CHARS`) is accepted with a warning;
 * over 240 (`DESCRIPTION_MAX_CHARS`) is accepted with the guideline warning instead.
 *
 * `inputSchema`: a JSON Schema object that `schemaProcessProblem` of `shared/schemaValidate.js` can walk: one that
 * expands past `SCHEMA_PROCESS_NODES_MAX` nodes, contains itself or is too deep for the stack is refused before
 * anything serializes it. The sidecar further restricts it to a documented subset when it converts it (see
 * `server/toolRegistry.ts`).
 *
 * `result.budgetBytes`: the script's own result budget, a positive integer. A larger budget than
 * `RESULT_HARD_CAP_MAX_BYTES` is clamped to it with a warning.
 *
 * `requires`: where the script can run. `'api'`: any client endpoint. `'dom'`: only an endpoint that renders and
 * measures (`dom: true`): an agent endpoint first, else a human GM tab. `'none'`: the sidecar itself; a client
 * cannot register it. Required, never defaulted.
 *
 * `mutates`: whether the script changes the world. Required, never defaulted: a definition without a boolean is
 * refused.
 *
 * `gate`: optional risk gate (a name in `GATES`) that must be open on the executing endpoint.
 * `allowedPluginModules` is not a script gate.
 *
 * `handleArgs`: optional list of at least one argument name whose text, or whose list of texts, may be given as a
 * reference to a stored result (`handle:<id>`) instead of inline. More than 4 names (`HANDLE_ARGS_MAX`) is accepted
 * with a warning. The sidecar replaces the reference with the text the session's handle holds before it sends the call
 * to the client (`server/handleInput.ts`). Each name must be a declared argument of type `string`, or an array of
 * `string`. It is not part of the listed definition.
 *
 * `moduleId`: the owning module id of a plugin script (required for that source, refused for the others): one or more
 * letters of either case, digits, `_` and `-`, as Foundry accepts (`isModuleId` of `shared/gates.js`), matched exactly.
 *
 * `requiresUserInteraction`: optional, only `true`. The sidecar lists the tool with
 * `_meta[USER_INTERACTION_META_KEY]: true`, which asks the MCP client to prompt the human before every call. The
 * sidecar also sets it for every name in `USER_INTERACTION_TOOLS`, whatever the definition says. It is not part of the
 * definition size.
 *
 * `destructive`: optional, only `false`, and only on a script with `mutates: true`. A script declares it only when
 * it never deletes or overwrites existing content; a side effect Foundry applies on its own, such as another scene
 * becoming inactive when an active scene is created, does not count. The sidecar then lists the tool with
 * `destructiveHint: false` beside `readOnlyHint: false`, where every other mutating tool keeps the MCP default
 * (destructive). It is a hint for MCP clients only: no gate or approval reads it. It is not part of the definition
 * size.
 *
 * The total of `{name, description, inputSchema}` serialized, `DEFINITION_MAX_BYTES`, is a guideline: the listed form
 * is measured where it is listed (the client registry and the sidecar), with a warning.
 *
 * Best-practice limits (definition size, description length, result budget, version form and length, `handleArgs`
 * count and the schema guidelines of `shared/schemaValidate.js`) only warn, for every source. Every other rule is
 * needed for the tool to work and refuses every source, with a reason that says what to change.
 *
 * The `source` of a script ('shipped', 'plugin' or 'agent') is not a field of the definition: it is implied by the
 * route the definition registered through, and the caller passes it to the validator.
 */
import { getBudget } from './budgets.js';
import { GATES, isModuleId } from './gates.js';
import { CONTROL_PATTERN } from './logText.js';
import { schemaProcessProblem } from './schemaValidate.js';

/**
 * @typedef {'shipped' | 'plugin' | 'agent'} ScriptSource
 * Where a script's code comes from; implied by the registering route, never a field of the definition.
 */

/**
 * @typedef {'none' | 'api' | 'dom'} ScriptRequires
 * Where a script runs: on the sidecar, on any client endpoint, or on a DOM-capable endpoint.
 */

/**
 * @typedef {object} ScriptDefinition
 * @property {string} name - The MCP tool name.
 * @property {string} version - A non-empty version string, semver-like and at most 32 characters by best practice.
 * @property {string} description - One non-empty line, at most 240 characters by guideline.
 * @property {object} inputSchema - A JSON Schema object describing the arguments.
 * @property {{ budgetBytes: number }} result - The result limits; `budgetBytes` is the script's own result budget.
 * @property {ScriptRequires} requires - Where the script runs.
 * @property {boolean} mutates - Whether the script changes the world.
 * @property {string} [gate] - A risk gate (a name in `GATES`) that must be open on the executing endpoint.
 * @property {string[]} [handleArgs] - Names of the text arguments that may be given as a handle reference.
 * @property {true} [strictNested] - Every object below the root refuses an undeclared key (not listed, so it costs no
 * definition budget).
 * @property {string} [moduleId] - The owning module id of a plugin script.
 * @property {true} [requiresUserInteraction] - The MCP client prompts the human before every call (not listed in the
 * definition size).
 * @property {false} [destructive] - The mutating script never deletes or overwrites existing content, so MCP clients
 * are told it is not destructive (not listed in the definition size).
 */

/**
 * @typedef {object} ScriptRegistryPayload
 * @property {number} apiVersion - Must equal `SCRIPT_API_VERSION`.
 * @property {ScriptDefinition[]} scripts - The endpoint's complete script list.
 * @property {import('./skills.js').SkillEntry[]} skills - The endpoint's complete skill list.
 */

/**
 * @typedef {{ ok: true, definition: ScriptDefinition, warnings: string[] }
 * | { ok: false, reason: string }} ScriptOutcome
 * The validator's result: a fresh normalized definition and any warnings, or the reason for the refusal.
 */

/**
 * The best-practice number of argument names in `handleArgs`; a definition past it is warned.
 * @type {number}
 */
export const HANDLE_ARGS_MAX = 4;

/**
 * The version of the registry payload and script definition contract; a payload with another value is refused.
 * @type {number}
 */
export const SCRIPT_API_VERSION = 1;

/**
 * The sources a script can come from, in trust order.
 * @type {readonly ScriptSource[]}
 */
export const SCRIPT_SOURCES = Object.freeze([
   'shipped',
   'plugin',
   'agent',
]);

/**
 * The values of a definition's `requires`.
 * @type {readonly ScriptRequires[]}
 */
export const SCRIPT_REQUIRES = Object.freeze([
   'none',
   'api',
   'dom',
]);

/**
 * Names the sidecar registers itself; no script may use them.
 * @type {readonly string[]}
 */
export const RESERVED_SCRIPT_NAMES = Object.freeze([
   'read_handle',
   'read_skill',
   'backup_documents',
   'list_backups',
   'restore_backup',
   'delete_backup',
   'save_script',
   'disable_script',
]);

/**
 * Names of the dispatcher tools a dispatcher session lists (`server/dispatcher.ts`), in the order it registers them;
 * no script of any source may use them, so a dispatched tool can never shadow one.
 * @type {readonly string[]}
 */
export const DISPATCHER_TOOL_NAMES = Object.freeze([
   'list_scripts',
   'describe_script',
   'run_script',
   'run_change_script',
]);

/**
 * The tool-level MCP `_meta` key that asks the client to prompt the human before every call of the tool.
 * @type {string}
 */
export const USER_INTERACTION_META_KEY = 'anthropic/requiresUserInteraction';

/**
 * Tool names the sidecar always lists with the user-interaction meta entry, whether or not the definition sets
 * `requiresUserInteraction`, so no client can register them without the prompt.
 * @type {readonly string[]}
 */
export const USER_INTERACTION_TOOLS = Object.freeze(['delete_pack']);

/**
 * A shipped or agent tool name: lowercase letters, digits, `_` and `-`, starting with a letter. A shipped name is
 * further refused when it holds `NAME_SEPARATOR`.
 * @type {RegExp}
 */
const CORE_NAME_PATTERN = /^[a-z][a-z0-9_-]*$/;

/**
 * A plugin tool name: letters of either case, digits, `_` and `-` in any position, the alphabet of a Foundry module id,
 * so every plugin name is also a valid Claude tool name (`^[a-zA-Z0-9_-]{1,64}$`) once Claude Code prefixes it.
 * @type {RegExp}
 */
export const PLUGIN_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

/**
 * The separator between the owner and the tool in plugin and agent tool names; a shipped name may not hold it, so a
 * registry entry without a `moduleId` cannot take a plugin tool's name and escape the plugin gate.
 * @type {string}
 */
const NAME_SEPARATOR = '__';

/**
 * The prefix Claude Code puts before each Wiretap tool name when it lists the tool to the model; it counts toward the
 * API's tool-name limit, and the dispatcher tools accept a name that carries it.
 * @type {string}
 */
export const CLIENT_TOOL_PREFIX = 'mcp__wiretap__';

/**
 * The name prefix of an agent-saved script, reserved for them: a plugin tool name that starts with it is refused.
 * @type {string}
 */
export const AGENT_PREFIX = `agent${NAME_SEPARATOR}`;

/**
 * A semver-like version: three numeric parts, optional prerelease and build identifiers.
 * @type {RegExp}
 */
const VERSION_PATTERN = /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Encodes text to UTF-8 to count bytes.
 * @type {TextEncoder}
 */
const ENCODER = new TextEncoder();

/**
 * Read an own property only, so an inherited or polluted field is never taken for client data.
 * @param {object} source - The object to read.
 * @param {string} key - The property name.
 * @returns {unknown} The own value, or undefined when the property is absent or inherited.
 */
function ownValue(source, key) {
   return Object.hasOwn(source, key) ? source[key] : undefined;
}

/**
 * Check that a value is a plain object: not null, not an array.
 * @param {unknown} value - The candidate to check.
 * @returns {boolean} Whether it is.
 */
function isRecord(value) {
   return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Build a refusal.
 * @param {string} reason - The short reason, starting with the field it concerns.
 * @returns {{ ok: false, reason: string }} The refusal.
 */
function refuse(reason) {
   return {
      ok: false,
      reason,
   };
}

/**
 * Check a script name against the rules of its source.
 * @param {unknown} name - The candidate.
 * @param {ScriptSource} source - The source the script registers as.
 * @param {unknown} moduleId - The definition's module id, already checked for a plugin script.
 * @returns {string | null} The reason the name is refused, or null when it is acceptable.
 */
function nameProblem(name, source, moduleId) {
   /** @type {number} The longest name any source may have. */
   const max = getBudget('PLUGIN_TOOL_NAME_MAX_CHARS').value;
   if (source === 'plugin') {
      /** @type {string} The prefix a plugin name starts with. */
      const pluginPrefix = `${moduleId}${NAME_SEPARATOR}`;
      if (
         typeof name !== 'string' ||
         !PLUGIN_NAME_PATTERN.test(name) ||
         !name.startsWith(pluginPrefix) ||
         name.length === pluginPrefix.length
      ) {
         return `name must be <moduleId>${NAME_SEPARATOR}<tool>, where <tool> uses only A-Z, a-z, 0-9, _ and -`;
      }
      // The prefix names agent-saved scripts only, so a module whose id is `agent` cannot take a saved tool's name.
      if (name.startsWith(AGENT_PREFIX)) {
         return `name starts with "${AGENT_PREFIX}", which is reserved for agent-saved scripts`;
      }
   } else if (typeof name !== 'string' || name.length > max || !CORE_NAME_PATTERN.test(name)) {
      return `name must be 1 to ${max} characters of a-z, 0-9, _ or -, starting with a letter`;
   } else if (source === 'shipped' && name.includes(NAME_SEPARATOR)) {
      return `a shipped tool name may not contain "${NAME_SEPARATOR}"; that form is <moduleId>${NAME_SEPARATOR}<tool> `
         + 'for plugin tools';
   }
   if (RESERVED_SCRIPT_NAMES.includes(name) || DISPATCHER_TOOL_NAMES.includes(name) || name in Object.prototype) {
      return 'name is reserved';
   }
   if (source === 'plugin' && name.length > max) {
      return `name is ${name.length} characters; Claude Code lists it as ${CLIENT_TOOL_PREFIX}<name> and the API `
         + `accepts at most ${max + CLIENT_TOOL_PREFIX.length}, so <moduleId>${NAME_SEPARATOR}<tool> may be at most `
         + `${max} characters`;
   }
   if (source === 'agent' && !(name.startsWith(AGENT_PREFIX) && name.length > AGENT_PREFIX.length)) {
      return `name must be ${AGENT_PREFIX}<name>`;
   }
   return null;
}

/**
 * Check the `handleArgs` of a definition against its argument schema. The sidecar resolves each listed name on its
 * own (`server/handleInput.ts`), so any number of names works; more than `HANDLE_ARGS_MAX` is a best practice left to
 * the caller's warning. An empty list, a repeated name or a name that is not a declared text argument cannot carry a
 * handle and refuses every source.
 * @param {unknown} handleArgs - The untrusted list.
 * @param {Record<string, unknown>} inputSchema - The argument schema.
 * @returns {string | null} The reason the list is refused, or null when it is acceptable.
 */
function handleArgsProblem(handleArgs, inputSchema) {
   if (!Array.isArray(handleArgs) || handleArgs.length < 1) {
      return 'handleArgs must list at least one argument name';
   }
   /** @type {unknown} The declared properties. */
   const properties = ownValue(inputSchema, 'properties');
   for (const [index, name] of handleArgs.entries()) {
      if (typeof name !== 'string' || handleArgs.indexOf(name) !== index) {
         return 'handleArgs must list each argument name once, as text';
      }
      /** @type {unknown} The declared schema of that argument. */
      const declared = isRecord(properties) ? ownValue(properties, name) : undefined;
      if (!isRecord(declared)) {
         return 'handleArgs may only name a declared argument';
      }
      /** @type {unknown} The items of a list argument. */
      const items = ownValue(declared, 'items');
      if (
         !(
            ownValue(declared, 'type') === 'string' ||
            (ownValue(declared, 'type') === 'array' && isRecord(items) && ownValue(items, 'type') === 'string')
         )
      ) {
         return 'handleArgs may only name a text argument or a list of texts';
      }
   }
   return null;
}

/**
 * Measure a tool definition as it is listed: UTF-8 bytes of `{name, description, inputSchema}`.
 * @param {string} name - The tool name.
 * @param {string} description - The one-line text the client lists.
 * @param {unknown} inputSchema - The JSON Schema.
 * @returns {number} The byte length.
 * @throws {TypeError} When the schema cannot be serialized (a cycle or a BigInt).
 */
export function definitionBytes(name, description, inputSchema) {
   return ENCODER.encode(
      JSON.stringify({
         name,
         description,
         inputSchema,
      }),
   ).length;
}

/**
 * Validate one script definition. Reads own properties only and copies the known fields, so nothing of the received
 * object is kept and a getter that throws or a field that cannot be serialized is a refusal, never an exception. Every
 * field is checked for every source. Every source passes the best-practice limits with a warning: a version over 32
 * characters or not semver-like, a description over 240 characters, a result budget over the hard cap (clamped to the
 * cap) and more than 4 `handleArgs` names; the listed size over `DEFINITION_MAX_BYTES` is measured and warned where
 * the definition is listed, not here. The source decides the name rules and `moduleId`; an agent definition, saved
 * through the `save_script` tool, follows the agent name rule. The schema is walked by `schemaProcessProblem` before
 * it is serialized, so a schema too large or too deep to process is refused without building its text.
 * @param {unknown} input - The untrusted definition.
 * @param {ScriptSource} source - The source implied by the route the definition registered through.
 * @returns {ScriptOutcome} A fresh definition (and warnings) or the reason for the refusal.
 */
export function validateScriptDefinition(input, source) {
   try {
      if (typeof source !== 'string' || !SCRIPT_SOURCES.includes(source)) {
         return refuse(`source must be one of ${SCRIPT_SOURCES.join(', ')}`);
      }
      if (!isRecord(input)) {
         return refuse('the definition is not an object');
      }
      /** @type {unknown} The untrusted name. */
      const name = ownValue(input, 'name');
      /** @type {unknown} The untrusted version. */
      const version = ownValue(input, 'version');
      /** @type {unknown} The untrusted description. */
      const description = ownValue(input, 'description');
      /** @type {unknown} The untrusted argument schema. */
      const inputSchema = ownValue(input, 'inputSchema');
      /** @type {unknown} The untrusted result limits. */
      const result = ownValue(input, 'result');
      /** @type {unknown} The untrusted `requires`. */
      const requires = ownValue(input, 'requires');
      /** @type {unknown} The untrusted `mutates`. */
      const mutates = ownValue(input, 'mutates');
      /** @type {unknown} The untrusted gate name. */
      const gate = ownValue(input, 'gate');
      /** @type {unknown} The untrusted module id. */
      const moduleId = ownValue(input, 'moduleId');
      /** @type {unknown} The untrusted list of arguments that may carry a handle. */
      const handleArgs = ownValue(input, 'handleArgs');
      /** @type {unknown} The untrusted nested-strictness flag. */
      const strictNested = ownValue(input, 'strictNested');
      /** @type {unknown} The untrusted user-interaction flag. */
      const requiresUserInteraction = ownValue(input, 'requiresUserInteraction');
      /** @type {unknown} The untrusted not-destructive flag. */
      const destructive = ownValue(input, 'destructive');
      if (source === 'plugin' && !isModuleId(moduleId)) {
         return refuse(
            'moduleId must be your module\'s id from module.json: one or more of A-Z, a-z, 0-9, _ and - '
               + '(no dots or spaces)',
         );
      }
      if (source !== 'plugin' && moduleId !== undefined) {
         return refuse('moduleId is only allowed on a plugin script');
      }
      /** @type {string | null} The reason the name is refused, if it is. */
      const badName = nameProblem(name, source, moduleId);
      if (badName !== null) {
         return refuse(badName);
      }
      /** @type {number} The version length a version is warned past. */
      const versionMax = getBudget('SCRIPT_VERSION_MAX_CHARS').value;
      // Only a non-empty string is needed to work: the sidecar compares the version as text in the tool's change
      // signature and nothing parses it as semver. The semver-like form and the length are best practices that warn.
      if (typeof version !== 'string' || version.length === 0) {
         return refuse('version must be a non-empty string');
      }
      /** @type {number} The description length a description is warned past as over the guideline. */
      const descriptionMax = getBudget('DESCRIPTION_MAX_CHARS').value;
      if (typeof description !== 'string' || description.length === 0 || CONTROL_PATTERN.test(description)) {
         return refuse('description must be one line of text, not empty');
      }
      if (!isRecord(inputSchema)) {
         return refuse('inputSchema must be an object');
      }
      // Walked before anything serializes the schema: a schema of a few shared objects can expand to billions of
      // nodes, which a serializer would try to write out in full.
      /** @type {string | null} Why the schema cannot be processed, if it cannot. */
      const unprocessable = schemaProcessProblem(inputSchema);
      if (unprocessable !== null) {
         return refuse(unprocessable);
      }
      if (!isRecord(result)) {
         return refuse('result must be an object with budgetBytes');
      }
      /** @type {unknown} The untrusted result budget. */
      const budgetBytes = ownValue(result, 'budgetBytes');
      /** @type {number} The largest result budget that applies; a larger one is clamped to it. */
      const budgetMax = getBudget('RESULT_HARD_CAP_MAX_BYTES').value;
      if (typeof budgetBytes !== 'number' || !Number.isInteger(budgetBytes) || budgetBytes < 1) {
         return refuse('result.budgetBytes must be a positive integer');
      }
      if (typeof requires !== 'string' || !SCRIPT_REQUIRES.includes(requires)) {
         return refuse(`requires must be one of ${SCRIPT_REQUIRES.join(', ')}`);
      }
      if (typeof mutates !== 'boolean') {
         return refuse('mutates must be declared as true or false');
      }
      /** @type {string | null} The reason `handleArgs` is refused, if it is. */
      const badHandleArgs = handleArgs === undefined ? null : handleArgsProblem(handleArgs, inputSchema);
      if (badHandleArgs !== null) {
         return refuse(badHandleArgs);
      }
      if (strictNested !== undefined && strictNested !== true) {
         return refuse('strictNested may only be true');
      }
      if (requiresUserInteraction !== undefined && requiresUserInteraction !== true) {
         return refuse('requiresUserInteraction may only be true');
      }
      if (destructive !== undefined && destructive !== false) {
         return refuse('destructive may only be false');
      }
      if (destructive === false && mutates !== true) {
         return refuse('destructive: false needs mutates: true');
      }
      if (
         gate !== undefined &&
         (typeof gate !== 'string' || !Object.hasOwn(GATES, gate) || gate === 'allowedPluginModules')
      ) {
         return refuse('gate must be a registered risk gate other than allowedPluginModules');
      }
      // The registry lists the schema as JSON, so it must serialize (a BigInt does not).
      try {
         JSON.stringify(inputSchema);
      } catch {
         return refuse('inputSchema cannot be serialized');
      }
      /** @type {string[]} Non-fatal findings: the best practices the definition passes. */
      const warnings = [];
      /** @type {number} The shipped name length past which a warning is logged. */
      const nameGuideline = getBudget('CORE_TOOL_NAME_MAX_CHARS').value;
      if (source === 'shipped' && name.length > nameGuideline) {
         warnings.push(`name is ${name.length} characters, over the ${nameGuideline}-character guideline`);
      }
      if (version.length > versionMax) {
         warnings.push(`version is ${version.length} characters, over the ${versionMax}-character best practice`);
      }
      if (!VERSION_PATTERN.test(version)) {
         warnings.push('version is not semver-like (MAJOR.MINOR.PATCH, for example 1.0.0)');
      }
      /** @type {number} The description length that draws a warning. */
      const target = getBudget('DESCRIPTION_TARGET_CHARS').value;
      if (description.length > descriptionMax) {
         warnings.push(
            `description is ${description.length} characters, over the ${descriptionMax}-character guideline`,
         );
      } else if (description.length > target) {
         warnings.push(`description is ${description.length} characters, over the ${target}-character target`);
      }
      if (budgetBytes > budgetMax) {
         warnings.push(`result.budgetBytes is ${budgetBytes}, over the ${budgetMax}-byte result cap; the cap applies`);
      }
      if (handleArgs !== undefined && handleArgs.length > HANDLE_ARGS_MAX) {
         warnings.push(`handleArgs lists ${handleArgs.length} names, over the ${HANDLE_ARGS_MAX}-name best practice`);
      }
      /** @type {ScriptDefinition} The normalized copy. */
      const definition = {
         name,
         version,
         description,
         inputSchema,
         result: { budgetBytes: Math.min(budgetBytes, budgetMax) },
         requires,
         mutates,
         ...(source === 'plugin' ? { moduleId } : {}),
         ...(gate === undefined ? {} : { gate }),
         ...(handleArgs === undefined ? {} : { handleArgs: [...handleArgs] }),
         ...(strictNested === undefined ? {} : { strictNested: true }),
         ...(requiresUserInteraction === undefined ? {} : { requiresUserInteraction: true }),
         ...(destructive === undefined ? {} : { destructive: false }),
      };
      return {
         ok: true,
         definition,
         warnings,
      };
   } catch {
      return refuse('the definition is unreadable');
   }
}

/**
 * Open a `bridge:registry` payload: an object with the current `apiVersion`, a `scripts` array and a `skills` array.
 * Entries are not judged here; callers validate each script with `validateScriptDefinition` and each skill with
 * `validateSkillEntry` (`shared/skills.js`).
 * @param {unknown} payload - The untrusted payload.
 * @returns {{ ok: true, scripts: unknown[], skills: unknown[] } | { ok: false, reason: string }} The raw entries or the
 * refusal reason.
 */
export function parseRegistryPayload(payload) {
   try {
      if (!isRecord(payload)) {
         return refuse(`the registry payload must be an object { apiVersion: ${SCRIPT_API_VERSION}, scripts: [...], `
            + 'skills: [...] }');
      }
      if (ownValue(payload, 'apiVersion') !== SCRIPT_API_VERSION) {
         return refuse(`apiVersion must be ${SCRIPT_API_VERSION}`);
      }
      /** @type {unknown} The payload's own script list. */
      const scripts = ownValue(payload, 'scripts');
      if (!Array.isArray(scripts)) {
         return refuse('scripts must be an array of script definitions');
      }
      /** @type {unknown} The payload's own skill list. */
      const skills = ownValue(payload, 'skills');
      if (!Array.isArray(skills)) {
         return refuse('skills must be an array of skill entries');
      }
      return {
         ok: true,
         scripts,
         skills,
      };
   } catch {
      return refuse('the registry payload is unreadable');
   }
}
