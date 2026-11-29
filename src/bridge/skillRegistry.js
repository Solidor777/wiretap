import { cleanForLog } from '$shared/logText.js';
import { validateSkillEntry } from '$shared/skills.js';

/**
 * @typedef {import('$shared/skills.js').SkillEntry} SkillEntry
 */

/**
 * @typedef {import('~/bridge/scripts/registry.js').RegistrationOutcome} RegistrationOutcome
 */

/**
 * @typedef {object} SkillRegistry
 * @property {(entry: unknown, source: 'shipped' | 'plugin') => RegistrationOutcome} register - Check and add one skill
 * from the given source; refuses with a logged reason and never throws.
 * @property {() => SkillEntry[]} skills - Fresh copies of every skill, in registration order.
 * @property {(listener: () => void) => () => void} subscribe - Call the listener after every accepted skill; returns
 * the unsubscribe function.
 * @property {(pending: Promise<unknown>) => void} track - Keep a pending registration until it settles.
 * @property {() => Promise<void>} settled - Resolve, never rejecting, once every registration tracked before the call
 * has settled.
 * @property {(line: string) => void} log - Write one line to the registry's log sink; never throws.
 */

/**
 * Longest skill label written to a log line, in UTF-8 bytes.
 * @type {number}
 */
const LOG_LABEL_BYTES = 48;

/**
 * Longest refusal reason written to a log line, in UTF-8 bytes.
 * @type {number}
 */
const LOG_REASON_BYTES = 200;

/**
 * Longest registered name echoed in a refusal reason, in UTF-8 bytes.
 * @type {number}
 */
const NAME_ECHO_BYTES = 64;

/**
 * Create a skill registry: the shipped and plugin skills a Foundry client offers to the sidecar. Registration checks
 * the route of the entry against its source, then the shared skill rules, then that no registered name equals it in
 * lower case (two skill folders that differ only in case are one folder on Windows). The stored entry holds the raw
 * `SKILL.md`: the sidecar writes the registered name into the frontmatter. There is no limit on the number of skills,
 * and the registry never keeps a reference to the objects it was given.
 * @param {object} [options] - Optional settings of the registry.
 * @param {(line: string) => void} [options.log] - Receives one line per refusal or listener failure; defaults to
 * `console.warn`.
 * @returns {SkillRegistry} A new, empty registry.
 */
export function createSkillRegistry(options = {}) {
   /**
    * Receives each log line; a throwing sink is ignored.
    * @type {(line: string) => void}
    */
   const sink = options.log ?? ((line) => console.warn(line));

   /** @type {SkillEntry[]} The accepted skills, in registration order. */
   const entries = [];

   /** @type {Set<string>} The lower-case names of the accepted skills. */
   const loweredNames = new Set();

   /** @type {Set<() => void>} The change listeners. */
   const listeners = new Set();

   /** @type {Set<Promise<unknown>>} The tracked registrations that have not settled yet. */
   const pending = new Set();

   /**
    * Write one line to the sink without ever throwing.
    * @param {string} line - One log line without a line break.
    * @returns {void}
    */
   function log(line) {
      try {
         sink(line);
      } catch {
         // A failing log sink must not turn a refusal into an exception.
      }
   }

   /**
    * Refuse a registration: log the reason and build the outcome.
    * @param {string} label - The skill's label for the log line.
    * @param {string} reason - The reason given to the author.
    * @returns {{ ok: false, reason: string }} The refusal.
    */
   function refuse(label, reason) {
      log(`Wiretap | skill registry refused ${JSON.stringify(label)}: ${cleanForLog(reason, LOG_REASON_BYTES)}`);
      return {
         ok: false,
         reason,
      };
   }

   /**
    * Tell every listener the skill set changed; a throwing listener is logged and does not stop the others.
    * @returns {void}
    */
   function notify() {
      for (const listener of [...listeners]) {
         try {
            listener();
         } catch (cause) {
            log(`Wiretap | skill registry listener failed: ${cleanForLog(cause?.message, LOG_REASON_BYTES)}`);
         }
      }
   }

   return {
      register(entry, source) {
         /** @type {string} The label used in log lines. */
         let label = '<unnamed>';
         /** @type {SkillEntry} The copy stored once the skill is accepted. */
         let stored;
         try {
            /** @type {boolean} Whether the entry is an object whose own fields can be read. */
            const isObject = typeof entry === 'object' && entry !== null;
            if (isObject && typeof entry.name === 'string') {
               label = cleanForLog(entry.name, LOG_LABEL_BYTES);
            }
            /** @type {unknown} The entry's own module id, or undefined. */
            const moduleId = isObject && Object.hasOwn(entry, 'moduleId') ? entry.moduleId : undefined;
            if (source === 'plugin' && moduleId === undefined) {
               return refuse(label, 'a plugin skill needs its moduleId');
            }
            if (source === 'shipped' && moduleId !== undefined) {
               return refuse(label, 'a shipped skill has no moduleId');
            }
            /** @type {import('$shared/skills.js').SkillOutcome} The shared rules' verdict. */
            const validated = validateSkillEntry(entry);
            if (!validated.ok) {
               return refuse(label, validated.reason);
            }
            /** @type {string} The name in lower case, the form two names are compared in. */
            const lowered = validated.skill.name.toLowerCase();
            if (loweredNames.has(lowered)) {
               return refuse(
                  label,
                  `name "${cleanForLog(validated.skill.name, NAME_ECHO_BYTES)}" is already registered: choose another `
                     + 'skill name',
               );
            }
            stored = {
               name: validated.skill.name,
               files: validated.skill.files,
            };
            if (validated.skill.moduleId !== undefined) {
               stored = {
                  moduleId: validated.skill.moduleId,
                  ...stored,
               };
            }
            loweredNames.add(lowered);
            entries.push(stored);
         } catch {
            return refuse(label, 'the registration could not be processed');
         }
         notify();
         return {
            ok: true,
            name: stored.name,
         };
      },

      skills() {
         return entries.map((entry) => structuredClone(entry));
      },

      subscribe(listener) {
         listeners.add(listener);
         return () => {
            listeners.delete(listener);
         };
      },

      track(promise) {
         pending.add(promise);
         /**
          * Forget the promise once it settles, whichever way.
          * @returns {void}
          */
         const forget = () => {
            pending.delete(promise);
         };
         promise.then(forget, forget);
      },

      async settled() {
         await Promise.allSettled([...pending]);
      },

      log,
   };
}

/**
 * The client's skill registry: the shipped and plugin skills of this Foundry client, pushed to the sidecar with the
 * scripts in `bridge:registry`.
 * @type {SkillRegistry}
 */
export const skillRegistry = createSkillRegistry();
