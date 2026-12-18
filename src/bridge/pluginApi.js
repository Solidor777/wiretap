import { getBudget } from '$shared/budgets.js';
import { isModuleId } from '$shared/gates.js';
import { cleanForLog } from '$shared/logText.js';
import { PLUGIN_NAME_PATTERN, SCRIPT_API_VERSION } from '$shared/scripts.js';
import { registerQuery as registerGuardedQuery } from '~/bridge/queryGuard.js';
import { scriptRegistry } from '~/bridge/scripts/registry.js';
import { fetchModuleText, readSkillFiles } from '~/bridge/skillFiles.js';
import { skillRegistry } from '~/bridge/skillRegistry.js';

/**
 * @typedef {import('~/bridge/scripts/registry.js').ScriptRegistry} ScriptRegistry
 */

/**
 * @typedef {import('~/bridge/scripts/registry.js').RegistrationOutcome} RegistrationOutcome
 */

/**
 * @typedef {import('~/bridge/skillRegistry.js').SkillRegistry} SkillRegistry
 */

/**
 * @typedef {object} PluginToolInput
 * @property {string} moduleId - The registering module's id from its `module.json`; the module must be active.
 * @property {string} name - The short tool name, one or more of `A-Z`, `a-z`, `0-9`, `_` and `-`, without the
 * `<moduleId>__` prefix; Wiretap registers `<moduleId>__<name>`.
 * @property {string} version - A non-empty version; one that is not semver-like or is over 32 characters registers
 * with a warning.
 * @property {string} description - One line that tells the agent what the tool does.
 * @property {Record<string, unknown>} inputSchema - The argument schema (the subset the sidecar converts).
 * @property {import('~/bridge/scripts/registry.js').ScriptHandler} handler - The code that runs a call.
 * @property {boolean} mutates - Whether a call can change the world.
 * @property {'api' | 'dom'} requires - What the handler needs on the client.
 * @property {{ budgetBytes: number }} [result] - The result limits; defaults to `COMPACT_VIEW_MAX_BYTES` (2000).
 * @property {string} [gate] - A risk gate every call also requires.
 * @property {string[]} [handleArgs] - The arguments that may carry a handle.
 * @property {boolean} [strictNested] - Whether nested objects refuse undeclared properties.
 * @property {boolean} [requiresUserInteraction] - Whether a call needs a user's interaction in the browser.
 * @property {false} [destructive] - Declares that a mutating tool never deletes or overwrites existing content, so
 * MCP clients are told it is not destructive.
 */

/**
 * @typedef {object} PluginSkillInput
 * @property {string} moduleId - The registering module's id from its `module.json`; the module must be active.
 * @property {string} name - The short skill name, one or more of `A-Z`, `a-z`, `0-9`, `_` and `-`, without the
 * `<moduleId>__` prefix; Wiretap registers `<moduleId>__<name>`.
 * @property {string[]} files - The skill's files relative to the module folder, `SKILL.md` first, every other file
 * below the folder of `SKILL.md`.
 */

/**
 * @typedef {object} PluginQueryInput
 * @property {string} moduleId - The registering module's id from its `module.json`; the module must be active.
 * @property {string} name - The short query name, one or more of `A-Z`, `a-z`, `0-9`, `_` and `-`, without the
 * `<moduleId>__` prefix; Wiretap registers `wiretap.<moduleId>__<name>`.
 * @property {import('~/bridge/queryGuard.js').QueryHandler} handler - The handler a GM sender reaches.
 */

/**
 * @typedef {object} PluginApi
 * @property {number} apiVersion - The plugin API version, `SCRIPT_API_VERSION`.
 * @property {(input: unknown) => RegistrationOutcome} registerTool - Register one plugin tool; never throws.
 * @property {(input: unknown) => Promise<RegistrationOutcome>} registerSkill - Register one plugin skill; never
 * rejects.
 * @property {(input: unknown) => RegistrationOutcome} registerQuery - Register one plugin user query behind the GM
 * check; never throws.
 */

/**
 * The hook Wiretap fires once from its `ready` hook on every client, with the plugin API as its argument.
 * @type {string}
 */
export const PLUGIN_HOOK = 'wiretap.registerTools';

/**
 * The optional input fields copied to the definition only when the input has them as own properties.
 * @type {readonly string[]}
 */
const OPTIONAL_FIELDS = Object.freeze([
   'gate',
   'handleArgs',
   'strictNested',
   'requiresUserInteraction',
   'destructive',
]);

/**
 * Longest tool label written to a log line, in UTF-8 bytes; the same bound the registry's log lines use.
 * @type {number}
 */
const LOG_LABEL_BYTES = 50;

/**
 * Longest module id echoed in the inactive-module reason, in UTF-8 bytes. The short-name reasons echo the whole id:
 * it names an active module, and the author needs the exact prefix.
 * @type {number}
 */
const ID_ECHO_BYTES = 64;

/**
 * The refusal reason for an input that is not one object.
 * @type {string}
 */
const NOT_AN_OBJECT = 'registerTool takes one object: { moduleId, name, version, description, inputSchema, handler, ' +
   'mutates, requires }';

/**
 * The refusal reason for a skill input that is not one object.
 * @type {string}
 */
const SKILL_NOT_AN_OBJECT = 'registerSkill takes one object: { moduleId, name, files }';

/**
 * The refusal reason for a query input that is not one object.
 * @type {string}
 */
const QUERY_NOT_AN_OBJECT = 'registerQuery takes one object: { moduleId, name, handler }';

/**
 * The refusal reason for a malformed module id; the same text the shared definition check gives a plugin tool.
 * @type {string}
 */
const MODULE_ID_REASON = 'moduleId must be your module\'s id from module.json: one or more of A-Z, a-z, 0-9, _ and - '
   + '(no dots or spaces)';

/**
 * The refusal reason for an input that could not be read, for example a getter that throws.
 * @type {string}
 */
const UNREADABLE = 'the registration could not be processed';

/**
 * Read an own property only, so an inherited or polluted field is never taken for the author's data.
 * @param {object} source - The object to read.
 * @param {string} key - The property name.
 * @returns {unknown} The own value, or undefined when the property is absent or inherited.
 */
function ownValue(source, key) {
   return Object.hasOwn(source, key) ? source[key] : undefined;
}

/**
 * Create the public plugin API on the script and skill registries. The object is frozen, so a module cannot replace
 * `registerTool` or `registerSkill` for the modules that run after it.
 * @param {object} options - The API's collaborators.
 * @param {ScriptRegistry} options.registry - The registry plugin tools register on.
 * @param {SkillRegistry} options.skills - The registry plugin skills register on.
 * @param {(id: string) => boolean} options.isModuleActive - Whether a module id names a module active in this world.
 * @param {() => boolean} options.isGM - Whether this client is a GM's, the only kind that connects to the sidecar.
 * @param {(path: string) => Promise<string>} options.readText - Reads one module file by its path below the Foundry
 * route.
 * @param {(name: string, handler: import('~/bridge/queryGuard.js').QueryHandler) => void} options.registerQuery -
 * Puts a query in `CONFIG.queries` behind the GM check (`registerQuery` of `queryGuard.js`).
 * @returns {Readonly<PluginApi>} The frozen API.
 */
export function createPluginApi({ registry, skills, isModuleActive, isGM, readText, registerQuery }) {
   /**
    * Refuse a registration before it reaches the registry: log the reason and build the outcome.
    * @param {string} label - The tool's label for the log line.
    * @param {string} reason - The reason given to the author.
    * @returns {{ ok: false, reason: string }} The refusal.
    */
   function refuse(label, reason) {
      registry.log(`Wiretap | plugin tool refused ${JSON.stringify(label)}: ${reason}`);
      return {
         ok: false,
         reason,
      };
   }

   /**
    * Register one plugin tool from another module. The author passes the short `name` and Wiretap registers
    * `<moduleId>__<name>` as a plugin script: best practices only warn, and a rule the tool needs to work refuses it
    * with a reason that says what to change. `result` defaults to `{ budgetBytes: 2000 }` (`COMPACT_VIEW_MAX_BYTES`).
    * Any module can claim any active module's id: Wiretap does not prove which module is calling, so the module gate
    * (`allowedPluginModules`) trusts the id. Every client registers its tools, but only GM clients connect to the
    * sidecar, so only a GM client's plugin tools reach the agent.
    * @param {unknown} input - The untrusted `PluginToolInput`.
    * @returns {RegistrationOutcome} `{ ok: true, name }` with the registered name, or `{ ok: false, reason }`; never
    * throws.
    */
   function registerTool(input) {
      /** @type {string} The label used in log lines. */
      let label = '<unnamed>';
      try {
         if (typeof input !== 'object' || input === null || Array.isArray(input)) {
            return refuse(label, NOT_AN_OBJECT);
         }
         /** @type {unknown} The untrusted module id. */
         const moduleId = ownValue(input, 'moduleId');
         /** @type {unknown} The untrusted short tool name. */
         const name = ownValue(input, 'name');
         /** @type {boolean} Whether the module id is well formed; a malformed one is refused by the validator. */
         const wellFormed = isModuleId(moduleId);
         /** @type {unknown} The name to register: the built name when both parts are strings, else the raw name. */
         const fullName = wellFormed && typeof name === 'string' ? `${moduleId}__${name}` : name;
         if (typeof fullName === 'string') {
            label = cleanForLog(fullName, LOG_LABEL_BYTES);
         }
         if (wellFormed && !isModuleActive(/** @type {string} */ (moduleId))) {
            return refuse(
               label,
               `moduleId "${cleanForLog(moduleId, ID_ECHO_BYTES)}" is not an active module in this world: pass your ` +
                  'own module\'s id and enable the module',
            );
         }
         if (wellFormed) {
            /** @type {string} The prefix Wiretap puts before the short name. */
            const prefix = `${moduleId}__`;
            // The short name is judged here, not by the validator, whose reason describes the built name.
            if (typeof name === 'string' && name.startsWith(prefix)) {
               return refuse(
                  label,
                  `name already starts with "${prefix}"; pass only the short name, Wiretap adds the prefix`,
               );
            }
            if (typeof name !== 'string' || !PLUGIN_NAME_PATTERN.test(name)) {
               return refuse(
                  label,
                  `name is your tool's short name: one or more of A-Z, a-z, 0-9, _ and -; Wiretap adds "${prefix}" ` +
                     'itself',
               );
            }
         }
         /** @type {unknown} The declared result limits, or undefined. */
         const result = ownValue(input, 'result');
         /** @type {Record<string, unknown>} The definition handed to the registry, which copies what it keeps. */
         const definition = {
            moduleId,
            name: fullName,
            version: ownValue(input, 'version'),
            description: ownValue(input, 'description'),
            inputSchema: ownValue(input, 'inputSchema'),
            result: result === undefined ? { budgetBytes: getBudget('COMPACT_VIEW_MAX_BYTES').value } : result,
            requires: ownValue(input, 'requires'),
            mutates: ownValue(input, 'mutates'),
         };
         for (const field of OPTIONAL_FIELDS) {
            if (Object.hasOwn(input, field)) {
               definition[field] = input[field];
            }
         }
         return registry.register(definition, ownValue(input, 'handler'), 'plugin');
      } catch {
         return refuse(label, UNREADABLE);
      }
   }

   /**
    * Refuse a skill registration before it reaches the skill registry: log the reason and build the outcome.
    * @param {string} label - The skill's label for the log line.
    * @param {string} reason - The reason given to the author.
    * @returns {{ ok: false, reason: string }} The refusal.
    */
   function refuseSkill(label, reason) {
      skills.log(`Wiretap | plugin skill refused ${JSON.stringify(label)}: ${reason}`);
      return {
         ok: false,
         reason,
      };
   }

   /**
    * Check, read and register one plugin skill; the body of `registerSkill`.
    * @param {unknown} input - The untrusted `PluginSkillInput`.
    * @returns {Promise<RegistrationOutcome>} The outcome; never rejects.
    */
   async function processSkill(input) {
      /** @type {string} The label used in log lines. */
      let label = '<unnamed>';
      try {
         if (typeof input !== 'object' || input === null || Array.isArray(input)) {
            return refuseSkill(label, SKILL_NOT_AN_OBJECT);
         }
         /** @type {unknown} The untrusted module id. */
         const moduleId = ownValue(input, 'moduleId');
         /** @type {unknown} The untrusted short skill name. */
         const name = ownValue(input, 'name');
         /** @type {boolean} Whether the module id is well formed; a malformed one is refused by the skill registry. */
         const wellFormed = isModuleId(moduleId);
         /** @type {unknown} The name to register: the built name when both parts are strings, else the raw name. */
         const fullName = wellFormed && typeof name === 'string' ? `${moduleId}__${name}` : name;
         if (typeof fullName === 'string') {
            label = cleanForLog(fullName, LOG_LABEL_BYTES);
         }
         if (!wellFormed) {
            // No file is read for a malformed id: the registry refuses it on its name before it looks at the files.
            return skills.register(
               {
                  moduleId,
                  name: fullName,
                  files: [],
               },
               'plugin',
            );
         }
         if (!isModuleActive(/** @type {string} */ (moduleId))) {
            return refuseSkill(
               label,
               `moduleId "${cleanForLog(moduleId, ID_ECHO_BYTES)}" is not an active module in this world: pass your ` +
                  'own module\'s id and enable the module',
            );
         }
         /** @type {string} The prefix Wiretap puts before the short name. */
         const prefix = `${moduleId}__`;
         if (typeof name === 'string' && name.startsWith(prefix)) {
            return refuseSkill(
               label,
               `name already starts with "${prefix}"; pass only the short name, Wiretap adds the prefix`,
            );
         }
         if (typeof name !== 'string' || !PLUGIN_NAME_PATTERN.test(name)) {
            return refuseSkill(
               label,
               `name is your skill's short name: one or more of A-Z, a-z, 0-9, _ and -; Wiretap adds "${prefix}" ` +
                  'itself',
            );
         }
         // Only a GM client connects to the sidecar, so another client's skill would reach no agent.
         if (!isGM()) {
            return {
               ok: true,
               name: /** @type {string} */ (fullName),
            };
         }
         /** @type {Awaited<ReturnType<typeof readSkillFiles>>} The skill's files, or the reason they are refused. */
         const read = await readSkillFiles(moduleId, ownValue(input, 'files'), readText);
         if (!read.ok) {
            return refuseSkill(label, read.reason);
         }
         return skills.register(
            {
               moduleId,
               name: fullName,
               files: read.files,
            },
            'plugin',
         );
      } catch {
         return refuseSkill(label, UNREADABLE);
      }
   }

   /**
    * Register one plugin skill from another module. The author passes the short `name` and the paths of the skill's
    * files in the module folder; on a GM client Wiretap reads the files from the Foundry server and registers
    * `<moduleId>__<name>` with the raw `SKILL.md` (the sidecar writes the registered name into it). On any other
    * client it checks the input and resolves the name without reading or registering. The outcome promise is tracked
    * on the skill registry before it is returned, so Wiretap can wait for every add-on's registrations.
    * @param {unknown} input - The untrusted `PluginSkillInput`.
    * @returns {Promise<RegistrationOutcome>} `{ ok: true, name }` with the registered name, or `{ ok: false, reason }`;
    * never rejects.
    */
   function registerSkill(input) {
      /** @type {Promise<RegistrationOutcome>} The registration's outcome. */
      const outcome = processSkill(input);
      skills.track(outcome);
      return outcome;
   }

   /**
    * Refuse a query registration: log the reason and build the outcome.
    * @param {string} label - The query's label for the log line.
    * @param {string} reason - The reason given to the author.
    * @returns {{ ok: false, reason: string }} The refusal.
    */
   function refuseQuery(label, reason) {
      registry.log(`Wiretap | plugin query refused ${JSON.stringify(label)}: ${reason}`);
      return {
         ok: false,
         reason,
      };
   }

   /**
    * Register one user query from another module as `wiretap.<moduleId>__<name>` in `CONFIG.queries`, behind the
    * same GM check as Wiretap's own queries, so a sender who is not a GM never reaches the handler. Every client
    * registers it, because the receiving client judges a query. A name already in `CONFIG.queries` is refused.
    * @param {unknown} input - The untrusted `PluginQueryInput`.
    * @returns {RegistrationOutcome} `{ ok: true, name }` with the registered name, or `{ ok: false, reason }`; never
    * throws.
    */
   function registerQueryInput(input) {
      /** @type {string} The label used in log lines. */
      let label = '<unnamed>';
      try {
         if (typeof input !== 'object' || input === null || Array.isArray(input)) {
            return refuseQuery(label, QUERY_NOT_AN_OBJECT);
         }
         /** @type {unknown} The untrusted module id. */
         const moduleId = ownValue(input, 'moduleId');
         /** @type {unknown} The untrusted short query name. */
         const name = ownValue(input, 'name');
         if (typeof name === 'string') {
            label = cleanForLog(name, LOG_LABEL_BYTES);
         }
         if (!isModuleId(moduleId)) {
            return refuseQuery(label, MODULE_ID_REASON);
         }
         /** @type {string} The prefix Wiretap puts before the short name. */
         const prefix = `${moduleId}__`;
         if (typeof name === 'string') {
            label = cleanForLog(`wiretap.${prefix}${name}`, LOG_LABEL_BYTES);
         }
         if (!isModuleActive(moduleId)) {
            return refuseQuery(
               label,
               `moduleId "${cleanForLog(moduleId, ID_ECHO_BYTES)}" is not an active module in this world: pass your ` +
                  'own module\'s id and enable the module',
            );
         }
         if (typeof name === 'string' && name.startsWith(prefix)) {
            return refuseQuery(
               label,
               `name already starts with "${prefix}"; pass only the short name, Wiretap adds the prefix`,
            );
         }
         if (typeof name !== 'string' || !PLUGIN_NAME_PATTERN.test(name)) {
            return refuseQuery(
               label,
               `name is your query's short name: one or more of A-Z, a-z, 0-9, _ and -; Wiretap adds "${prefix}" ` +
                  'itself',
            );
         }
         /** @type {string} The registered query name. */
         const fullName = `wiretap.${prefix}${name}`;
         if (Object.hasOwn(CONFIG.queries, fullName)) {
            return refuseQuery(
               label,
               `name "${cleanForLog(fullName, ID_ECHO_BYTES)}" is already registered: choose another query name`,
            );
         }
         /** @type {unknown} The untrusted handler. */
         const handler = ownValue(input, 'handler');
         if (typeof handler !== 'function') {
            return refuseQuery(label, 'handler must be a function');
         }
         registerQuery(fullName, /** @type {import('~/bridge/queryGuard.js').QueryHandler} */ (handler));
         return {
            ok: true,
            name: fullName,
         };
      } catch {
         return refuseQuery(label, UNREADABLE);
      }
   }

   return Object.freeze({
      apiVersion: SCRIPT_API_VERSION,
      registerTool,
      registerSkill,
      registerQuery: registerQueryInput,
   });
}

/**
 * The plugin API of this client, passed to the `wiretap.registerTools` hook. A module is active when Foundry's
 * `Module#active` is true (read: `client/packages/module.mjs:13-21`, a non-writable boolean fixed when the module's
 * package data is constructed).
 * @type {Readonly<PluginApi>}
 */
export const pluginApi = createPluginApi({
   registry: scriptRegistry,
   skills: skillRegistry,
   isModuleActive: (id) => game.modules?.get(id)?.active === true,
   isGM: () => game.user?.isGM === true,
   readText: fetchModuleText,
   registerQuery: registerGuardedQuery,
});
