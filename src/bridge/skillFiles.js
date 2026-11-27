import { cleanForLog, describeCause } from '$shared/logText.js';
import { SKILL_FILES_MAX, SKILL_FILE_NAME, isSafeSkillPath } from '$shared/skills.js';

/**
 * @typedef {import('$shared/skills.js').SkillFile} SkillFile
 */

/**
 * The refusal for a file list of the wrong shape, an unsafe path or a first file that is not `SKILL.md`.
 * @type {string}
 */
const SHAPE_REASON = 'files lists the skill\'s files relative to your module folder, SKILL.md first, for example '
   + '[\'skills/<name>/SKILL.md\', \'skills/<name>/references/fields.md\']';

/**
 * Longest path echoed in a refusal reason, in UTF-8 bytes.
 * @type {number}
 */
const PATH_ECHO_BYTES = 64;

/**
 * Longest read failure echoed in a refusal reason, in UTF-8 bytes.
 * @type {number}
 */
const CAUSE_ECHO_BYTES = 120;

/**
 * Check whether a file list has the shape a skill needs: 1 to `SKILL_FILES_MAX` safe paths, the first ending in the
 * segment `SKILL.md`.
 * @param {unknown} files - The untrusted file list.
 * @returns {files is string[]} Whether the list has that shape.
 */
function isSkillFileList(files) {
   if (!Array.isArray(files) || files.length < 1 || files.length > SKILL_FILES_MAX) {
      return false;
   }
   if (!files.every((path) => isSafeSkillPath(path))) {
      return false;
   }
   return files[0].split('/').at(-1) === SKILL_FILE_NAME;
}

/**
 * Read a skill's files from a module's folder. The skill folder is the folder of the first path, `SKILL.md`; every
 * other path must be below it. Every file is read at once from `modules/<moduleId>/<path>`, and the result holds the
 * paths relative to the skill folder, `SKILL.md` first, which is the form the bridge sends.
 * @param {string} moduleId - The id of the module whose folder holds the files.
 * @param {unknown} files - The untrusted paths relative to the module folder.
 * @param {(path: string) => Promise<string>} readText - Reads one file's text by its path below the Foundry route.
 * @returns {Promise<{ ok: true, files: SkillFile[] } | { ok: false, reason: string }>} The files, or the reason they
 * are refused; never rejects.
 */
export async function readSkillFiles(moduleId, files, readText) {
   if (!isSkillFileList(files)) {
      return {
         ok: false,
         reason: SHAPE_REASON,
      };
   }
   /** @type {string} The skill folder relative to the module folder; empty when SKILL.md is at the module root. */
   const folder = files[0].split('/').slice(0, -1).join('/');
   /** @type {string} The prefix every path below the skill folder starts with. */
   const prefix = folder === '' ? '' : `${folder}/`;
   /** @type {string | undefined} The first path outside the skill folder. */
   const outside = files.find((path) => !path.startsWith(prefix));
   if (outside !== undefined) {
      return {
         ok: false,
         reason: `file "${cleanForLog(outside, PATH_ECHO_BYTES)}" is outside the skill folder `
            + `"${cleanForLog(folder, PATH_ECHO_BYTES)}": list only files under the folder of SKILL.md`,
      };
   }
   /** @type {PromiseSettledResult<string>[]} The reads, in the order of the paths. */
   const results = await Promise.allSettled(files.map((path) => readText(`modules/${moduleId}/${path}`)));
   /** @type {number} The index of the first read that failed, or -1. */
   const failed = results.findIndex((result) => result.status === 'rejected');
   if (failed !== -1) {
      /** @type {string} The path of the file that could not be read, cleaned for the reason. */
      const path = cleanForLog(files[failed], PATH_ECHO_BYTES);
      return {
         ok: false,
         reason: `file "${path}" could not be read from modules/${moduleId}/${path}: `
            + describeCause(/** @type {PromiseRejectedResult} */ (results[failed]).reason, CAUSE_ECHO_BYTES),
      };
   }
   return {
      ok: true,
      files: files.map((path, index) => ({
         path: path.slice(prefix.length),
         text: /** @type {PromiseFulfilledResult<string>} */ (results[index]).value,
      })),
   };
}

/**
 * Read one text file the Foundry server serves, by its path below the data route (for example
 * `modules/<id>/skills/<name>/SKILL.md`). `foundry.utils.getRoute` adds the route prefix and the leading `/` (read:
 * `common/utils/helpers.mjs:702`).
 * @param {string} path - The path below the Foundry route.
 * @returns {Promise<string>} The file's text; rejects with `HTTP <status>` when the response is not ok.
 */
export async function fetchModuleText(path) {
   /** @type {Response} The server's response. */
   const response = await fetch(foundry.utils.getRoute(path));
   if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
   }
   return response.text();
}
