/**
 * The skill entry rules shared by the Foundry client (which registers skills) and the sidecar (which writes them to the
 * skill folder and serves them through a tool). Plain JS with no dependencies beyond the other shared modules; every
 * function reads own properties only and never throws. The client checks an entry before it sends it, and the sidecar
 * runs the same checks again on every entry it receives, because any local process can claim a GM endpoint and send
 * its own entries.
 *
 * A skill entry is `{ moduleId?, name, files }`:
 *
 * `moduleId`: present on a plugin skill only, a Foundry module id (`isModuleId`). An entry without an own `moduleId`
 * is a shipped skill.
 *
 * `name`: the folder name on disk and the frontmatter `name` Wiretap writes. A plugin skill is named
 * `<moduleId>__<skill>`, where `<skill>` uses `A-Z`, `a-z`, `0-9`, `_` and `-`, at most 64 characters in all. A
 * shipped skill is named exactly one of `SHIPPED_SKILL_NAMES`; none holds `_`, so an entry without a `moduleId`
 * cannot take a plugin skill's name and escape the module gate.
 *
 * `files`: 1 to 32 `{ path, text }` files, `SKILL.md` first. Every path is a safe relative path (`isSafeSkillPath`),
 * unique without case, and never the folder of another path; every text is at most 262,144 UTF-8 bytes. The first
 * file's text opens with the frontmatter subset `parseSkillFrontmatter` reads.
 */
import { isModuleId } from './gates.js';
import { cleanForLog } from './logText.js';
import { isWellFormedDescription } from './schemaValidate.js';
import { PLUGIN_NAME_PATTERN } from './scripts.js';
import { utf8Bytes } from './utf8.js';

/**
 * @typedef {object} SkillFile
 * One file of a skill, at a path relative to the skill folder.
 * @property {string} path - The relative path, `/`-separated.
 * @property {string} text - The file's text.
 */

/**
 * @typedef {object} SkillEntry
 * A skill as it travels over the bridge.
 * @property {string} [moduleId] - The owning module's id; present on a plugin skill only.
 * @property {string} name - The registered skill name.
 * @property {SkillFile[]} files - The skill's files, `SKILL.md` first.
 */

/**
 * @typedef {object} ValidSkill
 * A checked skill: fresh copies of the entry's fields plus the description read from its frontmatter.
 * @property {string} [moduleId] - The owning module's id; present on a plugin skill only.
 * @property {string} name - The registered skill name.
 * @property {string} description - The one-line frontmatter description.
 * @property {SkillFile[]} files - Fresh copies of the skill's files, `SKILL.md` first.
 */

/**
 * @typedef {{ ok: true, skill: ValidSkill } | { ok: false, reason: string }} SkillOutcome
 * The outcome of checking one skill entry.
 */

/**
 * @typedef {{ ok: true, name: string, description: string } | { ok: false, reason: string }} FrontmatterOutcome
 * The outcome of reading a SKILL.md frontmatter.
 */

/**
 * The file every skill starts with, at the top of its folder.
 * @type {string}
 */
export const SKILL_FILE_NAME = 'SKILL.md';

/**
 * The longest skill name, in characters.
 * @type {number}
 */
export const SKILL_NAME_MAX_CHARS = 64;

/**
 * The skills Wiretap ships; the only names an entry without a `moduleId` may take.
 * @type {ReadonlyArray<string>}
 */
export const SHIPPED_SKILL_NAMES = Object.freeze(['wiretap']);

/**
 * The most files one skill may hold.
 * @type {number}
 */
export const SKILL_FILES_MAX = 32;

/**
 * The largest skill file, in UTF-8 bytes.
 * @type {number}
 */
export const SKILL_FILE_MAX_BYTES = 262_144;

/**
 * The longest skill file path, in characters.
 * @type {number}
 */
export const SKILL_PATH_MAX_CHARS = 160;

/**
 * The most `/`-separated segments in one skill file path.
 * @type {number}
 */
export const SKILL_PATH_SEGMENTS_MAX = 8;

/**
 * The longest frontmatter description, in characters. Claude Code truncates a skill's listed description at 1,536
 * characters (source: https://code.claude.com/docs/en/skills.md, frontmatter reference).
 * @type {number}
 */
export const SKILL_DESCRIPTION_MAX_CHARS = 1536;

/**
 * One path segment: ASCII letters, digits, `.`, `_` and `-`, at most 64 characters, not starting with `.`, which
 * also refuses `.`, `..` and hidden names such as `.claude-plugin`.
 * @type {RegExp}
 */
const SEGMENT_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/;

/**
 * A Windows device name, alone or with an extension; a write to one can block the sidecar.
 * @type {RegExp}
 */
const DEVICE_NAME_PATTERN = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

/**
 * The line that opens and closes a frontmatter block.
 * @type {string}
 */
const FRONTMATTER_FENCE = '---';

/**
 * The refusal for a text that does not open and close a frontmatter block.
 * @type {string}
 */
const NO_FRONTMATTER_REASON = 'SKILL.md must start with YAML frontmatter: a --- line, a name: line and a description: '
   + 'line, then a --- line';

/**
 * The refusal for a description that is not one non-empty line.
 * @type {string}
 */
const DESCRIPTION_FORM_REASON = 'description must be one non-empty line without control characters';

/**
 * The refusal for a plugin skill whose module id is not one.
 * @type {string}
 */
const MODULE_ID_REASON = 'moduleId must be your module\'s id from module.json: one or more of A-Z, a-z, 0-9, _ and - '
   + '(no dots or spaces)';

/**
 * The refusal for a plugin skill name of the wrong form.
 * @type {string}
 */
const PLUGIN_NAME_REASON = 'name must be <moduleId>__<skill>, where <skill> uses only A-Z, a-z, 0-9, _ and -';

/**
 * The refusal for a file list of the wrong length or kind.
 * @type {string}
 */
const FILES_REASON = `files must list 1 to ${SKILL_FILES_MAX} files, ${SKILL_FILE_NAME} first`;

/**
 * The byte bound of a refused path quoted in a reason.
 * @type {number}
 */
const QUOTED_PATH_BYTES = 64;

/**
 * Check whether a value is a safe skill file path: a string of 1 to 160 characters made of 1 to 8 `/`-separated
 * segments, each of ASCII letters, digits, `.`, `_` and `-`, not starting or ending with `.` (Windows drops a
 * trailing dot) and not a Windows device name. Such a path cannot leave the skill folder on any platform.
 * @param {unknown} path - The untrusted path.
 * @returns {boolean} Whether it is safe.
 */
export function isSafeSkillPath(path) {
   if (typeof path !== 'string' || path.length < 1 || path.length > SKILL_PATH_MAX_CHARS) {
      return false;
   }
   /** @type {string[]} The path's segments. */
   const segments = path.split('/');
   if (segments.length > SKILL_PATH_SEGMENTS_MAX) {
      return false;
   }
   return segments.every((segment) => SEGMENT_PATTERN.test(segment) && !segment.endsWith('.')
      && !DEVICE_NAME_PATTERN.test(segment));
}

/**
 * Read a frontmatter value: the rest of the line after the key's colon, trimmed, with one pair of matching outer
 * single or double quotes removed.
 * @param {string} line - A line between the fences that starts with the key.
 * @param {string} key - The key that opens the line, colon included, such as `name:`.
 * @returns {string} The unquoted text after the colon.
 */
function frontmatterValue(line, key) {
   /** @type {string} The trimmed text after the colon. */
   const value = line.slice(key.length).trim();
   /** @type {string} The value's first character. */
   const first = value.charAt(0);
   if (value.length >= 2 && (first === '\'' || first === '"') && value.endsWith(first)) {
      return value.slice(1, -1);
   }
   return value;
}

/**
 * Read the frontmatter subset of a SKILL.md: the text starts with a `---` line (`\n` or `\r\n` endings) and a later
 * line is exactly `---`; among the lines between, the first line starting `name:` and the first starting
 * `description:` give the values. Other lines are left as they are. A description that opens a YAML block (`>` or
 * `|`) or continues on the next line (an indented line) is refused as not one line.
 * @param {string} text - The SKILL.md text.
 * @returns {FrontmatterOutcome} The name and description, or the reason the text is refused.
 */
export function parseSkillFrontmatter(text) {
   /** @type {string[]} The text's lines without their endings. */
   const lines = text.split(/\r?\n/);
   /** @type {number} The index of the closing fence line, or -1. */
   const end = lines.indexOf(FRONTMATTER_FENCE, 1);
   if (lines[0] !== FRONTMATTER_FENCE || end === -1) {
      return {
         ok: false,
         reason: NO_FRONTMATTER_REASON,
      };
   }
   /** @type {string[]} The frontmatter lines between the fences. */
   const block = lines.slice(1, end);
   /** @type {string | undefined} The first name line. */
   const nameLine = block.find((line) => line.startsWith('name:'));
   /** @type {string} The name value, or an empty string when there is no name line. */
   const name = nameLine === undefined ? '' : frontmatterValue(nameLine, 'name:');
   if (name === '') {
      return {
         ok: false,
         reason: 'SKILL.md frontmatter has no name: line',
      };
   }
   /** @type {number} The index of the first description line in the block, or -1. */
   const at = block.findIndex((line) => line.startsWith('description:'));
   if (at === -1) {
      return {
         ok: false,
         reason: 'SKILL.md frontmatter has no description: line',
      };
   }
   /** @type {string} The description value. */
   const description = frontmatterValue(block[at], 'description:');
   /** @type {string | undefined} The frontmatter line after the description, if any. */
   const next = block[at + 1];
   if (description.startsWith('>') || description.startsWith('|') || next?.startsWith(' ') || next?.startsWith('\t')
      || !isWellFormedDescription(description)) {
      return {
         ok: false,
         reason: DESCRIPTION_FORM_REASON,
      };
   }
   if (description.length > SKILL_DESCRIPTION_MAX_CHARS) {
      return {
         ok: false,
         reason: `description is ${description.length} characters; Claude Code shows at most `
            + `${SKILL_DESCRIPTION_MAX_CHARS}`,
      };
   }
   return {
      ok: true,
      name,
      description,
   };
}

/**
 * Replace the frontmatter `name` line of a SKILL.md with `name: <name>`, keeping every other line and every line
 * ending as it is. A text whose frontmatter has no name line is returned unchanged.
 * @param {string} text - The SKILL.md text, already accepted by `parseSkillFrontmatter`.
 * @param {string} name - The registered skill name to write.
 * @returns {string} The rewritten text.
 */
export function rewriteSkillName(text, name) {
   /** @type {string[]} The text split into lines (even indices) and their endings (odd indices). */
   const parts = text.split(/(\r?\n)/);
   if (parts[0] !== FRONTMATTER_FENCE) {
      return text;
   }
   for (let index = 2; index < parts.length && parts[index] !== FRONTMATTER_FENCE; index += 2) {
      if (parts[index].startsWith('name:')) {
         parts[index] = `name: ${name}`;
         return parts.join('');
      }
   }
   return text;
}

/**
 * Read an own property without reaching the prototype.
 * @param {object} object - The untrusted object to read from.
 * @param {string} key - The name of the property to read.
 * @returns {unknown} The own value, or undefined when the property is not own.
 */
function ownValue(object, key) {
   return Object.hasOwn(object, key) ? object[key] : undefined;
}

/**
 * Check whether a value is a plain object: not null and not an array.
 * @param {unknown} value - The candidate.
 * @returns {value is object} Whether it is a plain object.
 */
function isPlainObject(value) {
   return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Check a skill's name against its route: a plugin name `<moduleId>__<skill>` of at most 64 characters, or a shipped
 * name from `SHIPPED_SKILL_NAMES`.
 * @param {unknown} moduleId - The entry's own `moduleId`; undefined for a shipped skill.
 * @param {unknown} name - The entry's own `name`.
 * @returns {string | null} The reason the name is refused, or null when it is accepted.
 */
function nameRefusal(moduleId, name) {
   if (moduleId === undefined) {
      return SHIPPED_SKILL_NAMES.includes(/** @type {string} */ (name)) ? null
         : `a shipped skill name must be one of: ${SHIPPED_SKILL_NAMES.join(', ')}`;
   }
   if (!isModuleId(moduleId)) {
      return MODULE_ID_REASON;
   }
   /** @type {string} The prefix every name of this module starts with. */
   const prefix = `${moduleId}__`;
   if (typeof name !== 'string' || !name.startsWith(prefix) || !PLUGIN_NAME_PATTERN.test(name.slice(prefix.length))) {
      return PLUGIN_NAME_REASON;
   }
   if (name.length > SKILL_NAME_MAX_CHARS) {
      return `name is ${name.length} characters; a skill name may be at most ${SKILL_NAME_MAX_CHARS}`;
   }
   return null;
}

/**
 * Check a skill's file list and copy it: 1 to 32 `{ path, text }` files with safe paths, `SKILL.md` first, no path
 * repeated without case, no path the folder of another, every text within the byte bound.
 * @param {unknown} files - The entry's own `files`.
 * @returns {{ ok: true, files: SkillFile[] } | { ok: false, reason: string }} Fresh copies of the files, or the reason
 * the list is refused.
 */
function checkFiles(files) {
   if (!Array.isArray(files) || files.length < 1 || files.length > SKILL_FILES_MAX) {
      return {
         ok: false,
         reason: FILES_REASON,
      };
   }
   /** @type {SkillFile[]} The fresh copies, in order. */
   const copies = [];
   /** @type {string[]} The lower-case paths, in order. */
   const lowered = [];
   for (let index = 0; index < files.length; index += 1) {
      /** @type {unknown} The untrusted file. */
      const candidate = files[index];
      /** @type {unknown} The file's own path. */
      const path = isPlainObject(candidate) ? ownValue(candidate, 'path') : undefined;
      /** @type {unknown} The file's own text. */
      const text = isPlainObject(candidate) ? ownValue(candidate, 'text') : undefined;
      if (typeof path !== 'string' || typeof text !== 'string') {
         return {
            ok: false,
            reason: `files[${index}] must be { path, text }`,
         };
      }
      if (!isSafeSkillPath(path)) {
         return {
            ok: false,
            reason: `files[${index}].path "${cleanForLog(path, QUOTED_PATH_BYTES)}" is not a safe relative path: 1 to `
               + `${SKILL_PATH_SEGMENTS_MAX} segments of A-Z, a-z, 0-9, ., _ and - joined by /, none starting or `
               + `ending with ., at most ${SKILL_PATH_MAX_CHARS} characters`,
         };
      }
      if (index === 0 && path !== SKILL_FILE_NAME) {
         return {
            ok: false,
            reason: `files[0].path must be ${SKILL_FILE_NAME}`,
         };
      }
      /** @type {string} The path in lower case. */
      const lower = path.toLowerCase();
      if (lowered.includes(lower)) {
         return {
            ok: false,
            reason: `files[${index}].path repeats an earlier path (paths are compared without case)`,
         };
      }
      /** @type {number} The text's size in UTF-8 bytes. */
      const bytes = utf8Bytes(text);
      if (bytes > SKILL_FILE_MAX_BYTES) {
         return {
            ok: false,
            reason: `files[${index}].text is ${bytes} UTF-8 bytes; a skill file may be at most ${SKILL_FILE_MAX_BYTES}`,
         };
      }
      lowered.push(lower);
      copies.push({
         path,
         text,
      });
   }
   // A file and a folder of the same name cannot both exist on disk, so a path that is another's folder is refused.
   /** @type {number} The index of the first path that is the folder of another, or -1. */
   const folder = lowered.findIndex((lower) => lowered.some((other) => other.startsWith(`${lower}/`)));
   if (folder !== -1) {
      return {
         ok: false,
         reason: `files[${folder}].path is a folder of another file's path`,
      };
   }
   return {
      ok: true,
      files: copies,
   };
}

/**
 * Check one skill entry: its route (an own `moduleId` that is not undefined makes it a plugin skill), its name, its
 * files and its SKILL.md frontmatter. Reads own properties only and never throws: a throw while reading is a refusal.
 * @param {unknown} entry - The untrusted skill entry.
 * @returns {SkillOutcome} A fresh copy of the skill with its description, or the reason it is refused.
 */
export function validateSkillEntry(entry) {
   try {
      if (!isPlainObject(entry)) {
         return {
            ok: false,
            reason: 'a skill entry must be an object { moduleId?, name, files }',
         };
      }
      /** @type {unknown} The entry's own module id; undefined for a shipped skill. */
      const moduleId = ownValue(entry, 'moduleId');
      /** @type {unknown} The entry's own name. */
      const name = ownValue(entry, 'name');
      /** @type {string | null} The reason the name is refused, or null. */
      const refusal = nameRefusal(moduleId, name);
      if (refusal !== null) {
         return {
            ok: false,
            reason: refusal,
         };
      }
      /** @type {ReturnType<typeof checkFiles>} The checked file list. */
      const checked = checkFiles(ownValue(entry, 'files'));
      if (!checked.ok) {
         return checked;
      }
      /** @type {FrontmatterOutcome} The SKILL.md frontmatter. */
      const frontmatter = parseSkillFrontmatter(checked.files[0].text);
      if (!frontmatter.ok) {
         return frontmatter;
      }
      /** @type {ValidSkill} The checked skill. */
      const skill = {
         name: /** @type {string} */ (name),
         description: frontmatter.description,
         files: checked.files,
      };
      if (moduleId !== undefined) {
         skill.moduleId = /** @type {string} */ (moduleId);
      }
      return {
         ok: true,
         skill,
      };
   } catch {
      return {
         ok: false,
         reason: 'the skill entry is unreadable',
      };
   }
}
