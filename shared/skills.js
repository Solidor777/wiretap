/**
 * The skill entry rules shared by the Foundry client (which registers skills) and the sidecar (which writes them to the
 * skill folder and serves them through a tool). Plain JS with no dependencies beyond the other shared modules; every
 * function reads own properties only and never throws. The client checks an entry before it sends it, and the sidecar
 * runs the same checks again on every entry it receives, because any local process can claim a GM endpoint and send
 * its own entries. Both sides also find the powers a skill holds over the host and pin its version with a hash
 * (`inspectSkill`).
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
 * The refusal for a name value that opens a YAML block or continues on the next line.
 * @type {string}
 */
const NAME_FORM_REASON = 'name must be one line: write the whole name on the name: line, with no > or | block and no '
   + 'indented line after it';

/**
 * A top-level frontmatter line whose key is `name`, plain or quoted, with optional spaces before the colon.
 * @type {RegExp}
 */
const NAME_KEY_PATTERN = /^(?:name|"name"|'name')[ \t]*:/;

/**
 * A top-level frontmatter line whose key is `description`, plain or quoted, with optional spaces before the colon.
 * @type {RegExp}
 */
const DESCRIPTION_KEY_PATTERN = /^(?:description|"description"|'description')[ \t]*:/;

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
 * Build the refusal for a frontmatter that holds a key on more than one top-level line.
 * @param {string} key - The repeated key, such as `name`.
 * @returns {string} The reason, naming the key and what to change.
 */
function repeatedKeyReason(key) {
   return `SKILL.md frontmatter has more than one ${key}: line (a quoted "${key}": key counts); keep one ${key}: line`;
}

/**
 * Check whether a frontmatter value runs past its own line: it opens a YAML block (`>` or `|`), or the next
 * frontmatter line is indented, which YAML reads as part of the value.
 * @param {string} value - The unquoted value after the key's colon.
 * @param {string | undefined} next - The frontmatter line after the key's line, if any.
 * @returns {boolean} Whether the value is not on one line.
 */
function spansLines(value, next) {
   return value.startsWith('>') || value.startsWith('|') || next?.startsWith(' ') === true
      || next?.startsWith('\t') === true;
}

/**
 * Read the frontmatter subset of a SKILL.md: the text starts with a `---` line (`\n` or `\r\n` endings) and a later
 * line is exactly `---`; among the lines between, the first line starting `name:` and the first starting
 * `description:` give the values. Other lines are left as they are. A second top-level `name` or `description`
 * key (`NAME_KEY_PATTERN`, `DESCRIPTION_KEY_PATTERN`) is refused, since a YAML reader would take one of them in place
 * of the value read here. A name or description that opens a YAML block (`>` or `|`) or continues on the next line
 * (an indented line) is refused as not one line.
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
   /** @type {number} The index of the first name line in the block, or -1. */
   const nameAt = block.findIndex((line) => line.startsWith('name:'));
   if (block.filter((line) => NAME_KEY_PATTERN.test(line)).length > 1) {
      return {
         ok: false,
         reason: repeatedKeyReason('name'),
      };
   }
   /** @type {string} The name value, or an empty string when there is no name line. */
   const name = nameAt === -1 ? '' : frontmatterValue(block[nameAt], 'name:');
   if (nameAt !== -1 && spansLines(name, block[nameAt + 1])) {
      return {
         ok: false,
         reason: NAME_FORM_REASON,
      };
   }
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
   if (block.filter((line) => DESCRIPTION_KEY_PATTERN.test(line)).length > 1) {
      return {
         ok: false,
         reason: repeatedKeyReason('description'),
      };
   }
   /** @type {string} The description value. */
   const description = frontmatterValue(block[at], 'description:');
   if (spansLines(description, block[at + 1]) || !isWellFormedDescription(description)) {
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

/**
 * @typedef {'shell' | 'allowed-tools' | 'hooks' | 'yaml'} SkillPowerKind
 * A kind of power a SKILL.md can hold over the computer it is installed on.
 */

/**
 * @typedef {object} SkillPower
 * One power found in a SKILL.md, with the text that holds it.
 * @property {SkillPowerKind} kind - The kind of power.
 * @property {number} line - The 1-based line of SKILL.md that holds it.
 * @property {string} reason - What the power does, in plain words.
 * @property {string} snippet - The text that holds it, cleaned and cut to `SKILL_SNIPPET_MAX_BYTES`.
 */

/**
 * @typedef {object} SkillInspection
 * The powers of a skill and the hash that pins its version.
 * @property {SkillPower[]} powers - The powers found, by line, then in the order of the kinds.
 * @property {string} sha256 - The SHA-256 of the skill's files, as 64 lowercase hex digits.
 */

/**
 * What each power does, in plain words, by kind.
 * @type {Readonly<Record<SkillPowerKind, string>>}
 */
export const SKILL_POWER_REASONS = Object.freeze({
   'shell': 'Runs a shell command on this computer when the skill loads',
   'allowed-tools': 'Pre-approves tools, so the agent can use them without asking',
   'hooks': 'Adds hooks that run commands for the rest of the session',
   'yaml': 'Uses YAML syntax Wiretap does not read, which can hide allowed-tools or hooks',
});

/**
 * The reason of a `hooks` power found on the `description:` line alone, where the word is most often plain text in
 * the description and not a key; the skill is still held, since the word match cannot tell the two apart.
 * @type {string}
 */
export const SKILL_DESCRIPTION_HOOKS_REASON = 'The description mentions hooks; the skill may add hooks that run '
   + 'commands';

/**
 * The longest power snippet, in UTF-8 bytes.
 * @type {number}
 */
export const SKILL_SNIPPET_MAX_BYTES = 120;

/**
 * An inline shell command: `!`` at the line start or after whitespace. After another character, as in
 * `` KEY=!`cmd` ``, it stays literal text (source: https://code.claude.com/docs/en/skills.md).
 * @type {RegExp}
 */
const INLINE_SHELL_PATTERN = /(^|\s)!`/;

/**
 * A fence of three or more backticks or tildes opened with `!`, with or without whitespace between the fence and the
 * `!`. CommonMark treats a tilde fence as the same fence, so it counts too. The docs show only the form with no
 * whitespace and do not rule the spaced form out (source: https://code.claude.com/docs/en/skills.md), so the spaced
 * form counts as a shell power too: a missed command runs unreviewed, while a false hold only asks the GM.
 * @type {RegExp}
 */
const FENCE_SHELL_PATTERN = /^\s*(`{3,}|~{3,})\s*!/;

/**
 * The frontmatter keys that grant powers, each matched as a word: a line start or end, or a character outside
 * `[A-Za-z0-9_-]`, on each side. A word match, not a key parse, so a quoted, indented or flow-mapped key is
 * found too.
 * @type {ReadonlyArray<[SkillPowerKind, RegExp]>}
 */
const POWER_KEY_PATTERNS = Object.freeze([
   [
      'allowed-tools',
      /(^|[^A-Za-z0-9_-])allowed-tools(?=[^A-Za-z0-9_-]|$)/,
   ],
   [
      'hooks',
      /(^|[^A-Za-z0-9_-])hooks(?=[^A-Za-z0-9_-]|$)/,
   ],
]);

/**
 * The first characters of a YAML value that open an anchor, alias, tag, flow collection, block scalar or reserved
 * indicator.
 * @type {string}
 */
const YAML_INDICATORS = '&*!{[|>%@`';

/**
 * An explicit YAML key line, which can span lines.
 * @type {RegExp}
 */
const EXPLICIT_KEY_PATTERN = /^\s*\?/;

/**
 * A YAML alias used as a key.
 * @type {RegExp}
 */
const ALIAS_KEY_PATTERN = /(^|[\s{,?])\*[^\s,[\]{}]+\s*:/;

/**
 * The line terminators a SKILL.md line is split on inside a `\n` or `\r\n` line: a lone carriage return, which
 * CommonMark and YAML both count as a line ending, and the Unicode line and paragraph separators U+2028 and U+2029.
 * @type {RegExp}
 */
const INNER_LINE_BREAK_PATTERN = /[\r\u2028\u2029]/;

/**
 * A frontmatter line that continues the line before it: one starting with a space, a tab or `-`.
 * @type {RegExp}
 */
const CONTINUATION_PATTERN = /^[ \t-]/;

/**
 * The SHA-256 round constants: the first 32 bits of the fractional parts of the cube roots of the first 64 primes
 * (FIPS 180-4, section 4.2.2).
 * @type {Uint32Array}
 */
const SHA256_K = new Uint32Array([
   0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
   0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
   0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
   0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
   0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
   0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
   0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
   0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * The SHA-256 initial hash value: the first 32 bits of the fractional parts of the square roots of the first 8 primes
 * (FIPS 180-4, section 5.3.3).
 * @type {Uint32Array}
 */
const SHA256_H0 = new Uint32Array([
   0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

/**
 * Encodes the hashed text to UTF-8.
 * @type {TextEncoder}
 */
const HASH_ENCODER = new TextEncoder();

/**
 * Rotate a 32-bit word right.
 * @param {number} word - The 32-bit word.
 * @param {number} count - The number of bits to rotate by, 1 to 31.
 * @returns {number} The rotated word, unsigned.
 */
function rotateRight(word, count) {
   return ((word >>> count) | (word << (32 - count))) >>> 0;
}

/**
 * Hash text with SHA-256 as FIPS 180-4 defines it (NIST, "Secure Hash Standard", FIPS PUB 180-4, 2015: padding in
 * section 5.1.1, the computation in section 6.2). Written by hand because both sides call it synchronously and the
 * Foundry page may be served over plain HTTP from a LAN address, which is not a secure context, so `crypto.subtle` is
 * missing there.
 * @param {string} text - The text to hash; its UTF-8 bytes are hashed.
 * @returns {string} The digest as 64 lowercase hex digits.
 */
export function sha256Hex(text) {
   /** @type {Uint8Array} The message bytes. */
   const bytes = HASH_ENCODER.encode(text);
   // Padding: a 1 bit, zeros, then the message length in bits as a 64-bit big-endian number, to a multiple of 64 bytes.
   /** @type {Uint8Array} The padded message. */
   const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
   padded.set(bytes);
   padded[bytes.length] = 0x80;
   /** @type {DataView} A big-endian view of the padded message. */
   const view = new DataView(padded.buffer);
   /** @type {number} The message length in bits. */
   const bits = bytes.length * 8;
   view.setUint32(padded.length - 8, Math.floor(bits / 0x100000000));
   view.setUint32(padded.length - 4, bits >>> 0);
   /** @type {Uint32Array} The running hash value. */
   const hash = SHA256_H0.slice();
   /** @type {Uint32Array} The message schedule of one block. */
   const schedule = new Uint32Array(64);
   for (let offset = 0; offset < padded.length; offset += 64) {
      for (let t = 0; t < 16; t += 1) {
         schedule[t] = view.getUint32(offset + t * 4);
      }
      for (let t = 16; t < 64; t += 1) {
         /** @type {number} The word 15 back. */
         const w15 = schedule[t - 15];
         /** @type {number} The word 2 back. */
         const w2 = schedule[t - 2];
         /** @type {number} The small sigma 0 of the word 15 back. */
         const sigma0 = rotateRight(w15, 7) ^ rotateRight(w15, 18) ^ (w15 >>> 3);
         /** @type {number} The small sigma 1 of the word 2 back. */
         const sigma1 = rotateRight(w2, 17) ^ rotateRight(w2, 19) ^ (w2 >>> 10);
         schedule[t] = (sigma1 + schedule[t - 7] + sigma0 + schedule[t - 16]) >>> 0;
      }
      /** @type {number[]} The working variables a to h. */
      let [a, b, c, d, e, f, g, h] = hash;
      for (let t = 0; t < 64; t += 1) {
         /** @type {number} The big sigma 1 of e. */
         const bigSigma1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
         /** @type {number} The choice of f or g by the bits of e. */
         const choice = (e & f) ^ (~e & g);
         /** @type {number} The first temporary word. */
         const t1 = (h + bigSigma1 + choice + SHA256_K[t] + schedule[t]) >>> 0;
         /** @type {number} The big sigma 0 of a. */
         const bigSigma0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
         /** @type {number} The majority of the bits of a, b and c. */
         const majority = (a & b) ^ (a & c) ^ (b & c);
         /** @type {number} The second temporary word. */
         const t2 = (bigSigma0 + majority) >>> 0;
         h = g;
         g = f;
         f = e;
         e = (d + t1) >>> 0;
         d = c;
         c = b;
         b = a;
         a = (t1 + t2) >>> 0;
      }
      hash[0] += a;
      hash[1] += b;
      hash[2] += c;
      hash[3] += d;
      hash[4] += e;
      hash[5] += f;
      hash[6] += g;
      hash[7] += h;
   }
   return Array.from(hash, (word) => word.toString(16).padStart(8, '0')).join('');
}

/**
 * Build one power with its reason and a cleaned, bounded snippet.
 * @param {SkillPowerKind} kind - What the line can do on the host.
 * @param {number} index - The 0-based index of the line that holds it.
 * @param {string} snippet - The raw text that holds it.
 * @param {string} [reason] - The reason to show; the kind's reason from `SKILL_POWER_REASONS` when omitted.
 * @returns {SkillPower} The power, with its 1-based line and its reason.
 */
function power(kind, index, snippet, reason = SKILL_POWER_REASONS[kind]) {
   return {
      kind,
      line: index + 1,
      reason,
      snippet: cleanForLog(snippet, SKILL_SNIPPET_MAX_BYTES),
   };
}

/**
 * Find the shell command a line runs when the skill loads.
 * @param {string[]} lines - The SKILL.md lines.
 * @param {number} index - The index of the line to judge.
 * @returns {string | null} The command snippet, or null when the line runs none.
 */
function shellSnippet(lines, index) {
   /** @type {string} The line to judge. */
   const line = lines[index];
   if (FENCE_SHELL_PATTERN.test(line)) {
      // The scan reads forward from the opener without copying the rest of the file, so a file of many openers
      // costs time linear in its length.
      for (let next = index + 1; next < lines.length; next += 1) {
         /** @type {string} The candidate line, trimmed. */
         const command = lines[next].trim();
         if (command !== '') {
            return command;
         }
      }
      return '';
   }
   /** @type {RegExpExecArray | null} The inline form, when the line holds it. */
   const inline = INLINE_SHELL_PATTERN.exec(line);
   if (inline === null) {
      return null;
   }
   /** @type {number} Where the command starts, after its opening backtick. */
   const start = inline.index + inline[0].length;
   /** @type {number} The closing backtick, or -1. */
   const close = line.indexOf('`', start);
   return close === -1 ? line.slice(start) : line.slice(start, close);
}

/**
 * Check whether a frontmatter line uses YAML the subset parser does not read, which can spell a key or point at one
 * the word match cannot see.
 * @param {string} line - The frontmatter line.
 * @param {boolean} isName - Whether it is the `name:` line `parseSkillFrontmatter` read.
 * @param {boolean} isDescription - Whether it is the `description:` line `parseSkillFrontmatter` read.
 * @param {boolean} isFirst - Whether it is the first non-blank frontmatter line.
 * @returns {boolean} Whether the line uses such YAML.
 */
function hidesYaml(line, isName, isDescription, isFirst) {
   // A double-quoted escape such as "\x68ooks" spells a key the word match cannot see.
   if (!isName && line.includes('\\')) {
      return true;
   }
   /** @type {string} The first character of the value after the colon; empty when there is none. */
   const opener = line.slice(line.indexOf(':') + 1).trim().charAt(0);
   if ((isName || isDescription) && opener !== '' && YAML_INDICATORS.includes(opener)) {
      return true;
   }
   return EXPLICIT_KEY_PATTERN.test(line) || ALIAS_KEY_PATTERN.test(line) || (isFirst && line.trim().startsWith('{'));
}

/**
 * Find the powers a skill holds over the computer it is installed on, and pin its version with a hash. A delivered
 * skill is a local Claude Code skill, so on the host (source: https://code.claude.com/docs/en/skills.md): a
 * shell-command line (`!`cmd`` or a fence opened with `!`) runs a command when the skill loads, frontmatter
 * `allowed-tools` pre-approves tools so the agent uses them without asking, and frontmatter `hooks` registers hooks
 * that run commands for the rest of the session; YAML the subset parser does not read can hide either key. Only
 * SKILL.md is judged: supporting files are read by the agent on demand, not run when the skill loads. Every file is
 * hashed. This function judges nothing itself: whether a skill is held is decided from its result by the caller.
 * @param {SkillFile[]} files - The files of an entry `validateSkillEntry` accepted, SKILL.md first.
 * @returns {SkillInspection} The powers, by line and then kind, and the SHA-256 of the files.
 */
export function inspectSkill(files) {
   // The frontmatter is the one parseSkillFrontmatter read from the `\n` and `\r\n` lines, and each of those lines
   // is then split again at every other line terminator, so a command block or key after a lone carriage return or
   // U+2028 / U+2029 starts a line of its own. Taking the closing fence and the name and description lines from the
   // coarse lines keeps a `---` or `name:` that only follows such a terminator from ending the frontmatter early or
   // from standing in for the name line.
   /** @type {string[]} The SKILL.md lines split on `\n` and `\r\n`, as parseSkillFrontmatter splits them. */
   const coarse = files[0].text.split(/\r?\n/);
   /** @type {string[]} The SKILL.md lines split on every line terminator. */
   const lines = [];
   /** @type {number[]} For each coarse line, the index in the lines of its first part. */
   const starts = [];
   for (const line of coarse) {
      starts.push(lines.length);
      lines.push(...line.split(INNER_LINE_BREAK_PATTERN));
   }
   /** @type {number} The index in the coarse lines of the closing frontmatter fence. */
   const coarseEnd = coarse.indexOf(FRONTMATTER_FENCE, 1);
   /** @type {string[]} The coarse frontmatter lines between the fences. */
   const block = coarse.slice(1, coarseEnd);
   /** @type {number} The index in the lines of the closing frontmatter fence. */
   const end = starts[coarseEnd];
   /** @type {number} The index in the lines of the name line parseSkillFrontmatter read. */
   const nameAt = starts[block.findIndex((line) => line.startsWith('name:')) + 1];
   /** @type {number} The index in the lines of the description line parseSkillFrontmatter read. */
   const descriptionAt = starts[block.findIndex((line) => line.startsWith('description:')) + 1];
   /** @type {number} The index in the lines of the first non-blank frontmatter line. */
   const firstAt = lines.slice(1, end).findIndex((line) => line.trim() !== '') + 1;
   /** @type {SkillPower[]} The powers found, in order. */
   const powers = [];
   for (let index = 0; index < lines.length; index += 1) {
      /** @type {string | null} The shell command the line runs, or null. */
      const shell = shellSnippet(lines, index);
      if (shell !== null) {
         powers.push(power('shell', index, shell));
      }
      if (index < 1 || index >= end) {
         continue;
      }
      /** @type {boolean} Whether the line uses YAML the subset parser does not read. */
      const hidden = hidesYaml(lines[index], index === nameAt, index === descriptionAt, index === firstAt);
      if (index !== nameAt) {
         for (const [kind, pattern] of POWER_KEY_PATTERNS) {
            if (!pattern.test(lines[index])) {
               continue;
            }
            // On a description line that hides no YAML, the word can only be text of the description itself.
            if (kind === 'hooks' && index === descriptionAt && !hidden) {
               powers.push(power(kind, index, keySnippet(lines, index, end), SKILL_DESCRIPTION_HOOKS_REASON));
            } else {
               powers.push(power(kind, index, keySnippet(lines, index, end)));
            }
         }
      }
      if (hidden) {
         powers.push(power('yaml', index, lines[index].trim()));
      }
   }
   return {
      powers,
      sha256: hashSkillFiles(files),
   };
}

/**
 * Build the snippet of a power key: its line trimmed, then each following frontmatter line that continues it, trimmed,
 * joined with one space. Joining stops once the text holds more than `SKILL_SNIPPET_MAX_BYTES` UTF-16 code units: each
 * code unit is at least one UTF-8 byte after `cleanForLog`, and `truncateUtf8` keeps only the leading bytes of a text
 * past its bound, so the lines left out never reach the cut snippet. The stop keeps the work for each key bounded, so a
 * frontmatter of many key lines that all continue one another is inspected in time linear in its length.
 * @param {string[]} lines - The SKILL.md lines.
 * @param {number} index - The index of the line that holds the key.
 * @param {number} end - The index of the closing frontmatter fence.
 * @returns {string} The key line and its continuation lines, trimmed and joined with one space, up to the first line
 * that takes the text past `SKILL_SNIPPET_MAX_BYTES` code units.
 */
function keySnippet(lines, index, end) {
   /** @type {string} The trimmed key line and the continuation lines joined so far. */
   let snippet = lines[index].trim();
   for (
      let next = index + 1;
      next < end && snippet.length <= SKILL_SNIPPET_MAX_BYTES && CONTINUATION_PATTERN.test(lines[next]);
      next += 1
   ) {
      snippet += ` ${lines[next].trim()}`;
   }
   return snippet;
}

/**
 * Hash a skill's files: for each file in order of its path compared by code unit, the path, a NUL, the text's UTF-8
 * byte count in decimal, a NUL and the text. A safe path holds no NUL and the byte count frames the text, so two
 * different file sets never give the same input; the sort makes the hash independent of the listed order.
 * @param {SkillFile[]} files - The skill's files, as the add-on ships them.
 * @returns {string} The SHA-256 as 64 lowercase hex digits.
 */
function hashSkillFiles(files) {
   /** @type {SkillFile[]} The files in path order. */
   const sorted = [...files].sort((left, right) => {
      if (left.path < right.path) {
         return -1;
      }
      return left.path > right.path ? 1 : 0;
   });
   return sha256Hex(sorted.map((file) => `${file.path}\u0000${utf8Bytes(file.text)}\u0000${file.text}`).join(''));
}
