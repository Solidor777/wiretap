import { fetchModuleText, readSkillFiles } from '~/bridge/skillFiles.js';
import { skillRegistry } from '~/bridge/skillRegistry.js';

/**
 * @typedef {import('~/bridge/scripts/registry.js').RegistrationOutcome} RegistrationOutcome
 */

/**
 * The files of the shipped `wiretap` skill, relative to the Wiretap module folder: `SKILL.md` first, then the
 * reference file it points to.
 * @type {readonly string[]}
 */
export const SHIPPED_SKILL_FILES = Object.freeze([
   'skills/wiretap/SKILL.md',
   'skills/wiretap/reference.md',
]);

/**
 * Read the shipped `wiretap` skill from the Wiretap module folder and register it as a shipped skill, so it reaches
 * agents the same way an add-on's skills do. A failure is logged and resolved as the refusal.
 * @param {object} [options] - The collaborators; the defaults are the client's own.
 * @param {import('~/bridge/skillRegistry.js').SkillRegistry} [options.skills] - The registry the skill registers on.
 * @param {(path: string) => Promise<string>} [options.readText] - Reads one file by its path below the Foundry route.
 * @returns {Promise<RegistrationOutcome>} The outcome; never rejects.
 */
export async function registerShippedSkills({ skills = skillRegistry, readText = fetchModuleText } = {}) {
   /** @type {Awaited<ReturnType<typeof readSkillFiles>>} The skill's files, or the reason they could not be read. */
   const read = await readSkillFiles('wiretap', SHIPPED_SKILL_FILES, readText);
   /** @type {RegistrationOutcome} The registration's outcome. */
   const outcome = read.ok
      ? skills.register({
         name: 'wiretap',
         files: read.files,
      }, 'shipped')
      : read;
   if (!outcome.ok) {
      skills.log(`Wiretap | shipped skill "wiretap" was not registered: ${outcome.reason}`);
   }
   return outcome;
}
