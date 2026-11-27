/**
 * The bridge settings a GM client reports to the sidecar beside its risk-gate snapshot: world settings the sidecar
 * needs to act on, as opposed to gates, which only open or close a class of operation. Plain JS so the Foundry client
 * and the sidecar both import it.
 */

import { PLUGIN_NAME_PATTERN } from './scripts.js';
import { utf8Bytes } from './utf8.js';

// Longest `backupFolder` value, in UTF-8 bytes; a longer value is treated as unset.
export const BACKUP_FOLDER_MAX_BYTES = 1024;

// Longest skill name a decision may hold, in characters.
const SKILL_NAME_MAX_LENGTH = 64;

// The separator a plugin skill name holds between its module id and its own name.
const PLUGIN_SKILL_SEPARATOR = '__';

// A sha256 digest in lowercase hex.
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

/**
 * The names of every bridge setting, `backupFolder` and `skillDecisions`; a `BridgeSettings` has exactly these keys.
 * @type {readonly string[]}
 */
export const BRIDGE_SETTING_KEYS = Object.freeze([
   'backupFolder',
   'skillDecisions',
]);

/**
 * @typedef {object} SkillDecision
 * The GM's ruling on one version of a risky plugin skill.
 * @property {string} name - The registered plugin skill name, `<moduleId>__<name>`.
 * @property {string} sha256 - The lowercase hex sha256 of the skill version the ruling is for.
 * @property {'allow' | 'block'} decision - Whether that version may reach disk and the `read_skill` tool.
 */

/**
 * @typedef {object} BridgeSettings
 * @property {string} backupFolder - The absolute path of the folder backups are written to; empty means the sidecar's
 * default folder.
 * @property {SkillDecision[]} skillDecisions - The GM's rulings on risky plugin skills, at most one per name.
 */

// A control character; none is allowed in a folder path.
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * @typedef {'tooLong' | 'control'} BackupFolderProblem
 * Why a `backupFolder` string is treated as unset: `tooLong` past `BACKUP_FOLDER_MAX_BYTES`, `control` for a control
 * character.
 */

/**
 * Name what makes a `backupFolder` string unusable, so the sanitizer and the client notice judge it by one rule.
 * @param {string} folder - The stored folder path.
 * @returns {BackupFolderProblem | null} The problem, or null when the value is usable.
 */
export function backupFolderProblem(folder) {
   if (utf8Bytes(folder) > BACKUP_FOLDER_MAX_BYTES) {
      return 'tooLong';
   }
   if (CONTROL_CHARACTER.test(folder)) {
      return 'control';
   }
   return null;
}

/**
 * Build the default bridge settings.
 * @returns {BridgeSettings} A fresh object with every setting unset.
 */
export function defaultBridgeSettings() {
   return {
      backupFolder: '',
      skillDecisions: [],
   };
}

/**
 * Read one untrusted decision entry into a fresh decision. Only own properties of a plain object are read.
 * @param {unknown} entry - The untrusted entry.
 * @returns {SkillDecision | null} The decision, or null when the entry is not a well-formed plugin skill decision.
 */
function readSkillDecision(entry) {
   if (entry === null || typeof entry !== 'object') {
      return null;
   }
   /** @type {object | null} The entry's prototype; a plain object has `Object.prototype` or none. */
   const prototype = Object.getPrototypeOf(entry);
   if (prototype !== Object.prototype && prototype !== null) {
      return null;
   }
   if (!Object.hasOwn(entry, 'name') || !Object.hasOwn(entry, 'sha256') || !Object.hasOwn(entry, 'decision')) {
      return null;
   }
   /** @type {Record<string, unknown>} The entry, read by key; each getter is called once. */
   const record = /** @type {Record<string, unknown>} */ (entry);
   /** @type {unknown} The skill name. */
   const name = record.name;
   /** @type {unknown} The version hash. */
   const sha256 = record.sha256;
   /** @type {unknown} The ruling. */
   const decision = record.decision;
   if (
      typeof name !== 'string'
      || name.length < 1
      || name.length > SKILL_NAME_MAX_LENGTH
      || !PLUGIN_NAME_PATTERN.test(name)
      || !name.includes(PLUGIN_SKILL_SEPARATOR)
   ) {
      return null;
   }
   if (typeof sha256 !== 'string' || !SHA256_PATTERN.test(sha256)) {
      return null;
   }
   if (decision !== 'allow' && decision !== 'block') {
      return null;
   }
   return {
      name,
      sha256,
      decision,
   };
}

/**
 * Build the skill decisions from an untrusted value. A value that is not an array gives none; each element is kept
 * only as a well-formed plugin skill decision (shipped skills are never judged, so their names carry no `__`), and a
 * name already kept drops the later entry. The count is not bounded here: on the sidecar the Socket.IO message bound
 * holds it. Never throws: an element whose reads throw is dropped, and a value whose iteration throws gives none.
 * @param {unknown} value - The untrusted decision list.
 * @returns {SkillDecision[]} A fresh list of fresh decisions.
 */
export function sanitizeSkillDecisions(value) {
   if (!Array.isArray(value)) {
      return [];
   }
   /** @type {SkillDecision[]} The decisions kept so far. */
   const kept = [];
   /** @type {Set<string>} The names kept so far. */
   const names = new Set();
   try {
      for (const entry of value) {
         /** @type {SkillDecision | null} The entry as a decision, when it is one. */
         let decision;
         try {
            decision = readSkillDecision(entry);
         } catch {
            decision = null;
         }
         if (decision !== null && !names.has(decision.name)) {
            names.add(decision.name);
            kept.push(decision);
         }
      }
   } catch {
      return [];
   }
   return kept;
}

/**
 * Build complete bridge settings from an untrusted value. Only own properties are read; a `backupFolder` that is not
 * a string of at most `BACKUP_FOLDER_MAX_BYTES` UTF-8 bytes without control characters is treated as unset, and
 * `skillDecisions` is read through `sanitizeSkillDecisions`.
 * @param {unknown} input - The untrusted settings object.
 * @returns {BridgeSettings} A fresh, complete settings object; the defaults when the input cannot be read.
 */
export function sanitizeBridgeSettings(input) {
   /** @type {BridgeSettings} The settings under construction. */
   const settings = defaultBridgeSettings();
   if (input === null || typeof input !== 'object') {
      return settings;
   }
   try {
      /** @type {PropertyDescriptor | undefined} The own `backupFolder` property, when there is one. */
      const descriptor = Object.getOwnPropertyDescriptor(input, 'backupFolder');
      /** @type {unknown} Its value; a getter is called once. */
      const folder = descriptor === undefined
         ? undefined
         : /** @type {Record<string, unknown>} */ (input).backupFolder;
      if (typeof folder === 'string' && backupFolderProblem(folder) === null) {
         settings.backupFolder = folder;
      }
      if (Object.getOwnPropertyDescriptor(input, 'skillDecisions') !== undefined) {
         settings.skillDecisions = sanitizeSkillDecisions(
            /** @type {Record<string, unknown>} */ (input).skillDecisions,
         );
      }
   } catch {
      return defaultBridgeSettings();
   }
   return settings;
}
